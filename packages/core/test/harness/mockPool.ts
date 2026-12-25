/** A node with a pool, on a chain a test writes: what is sent, what is lost, and when it is mined. */
import { Effect, type Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { keccak256, parseTransaction } from "viem";
import {
  Block,
  type Hash,
  type Hex,
  RpcError,
  Transport,
  TransportError,
} from "../../src/index.ts";
import * as MockChain from "./mockChain.ts";

const hex = (value: number) => `0x${value.toString(16)}`;

/** A node that does not answer. */
export const unreachable = new TransportError.TransportError({
  reason: { _tag: "Unreachable" },
  message: "The node could not be reached",
});

export const refusal = (message: string) => RpcError.fromWire({ code: -32000, message });

/**
 * What a node does with signed bytes. `lost`: it takes them, and its answer is lost. `never`: they
 * do not arrive. A sentence: it refuses them with it. An error: it takes them, and says that. By
 * default, and when it is `taken`, it takes them, and says so.
 */
export type Fate = "taken" | "lost" | "never" | (string & {}) | RpcError.RpcError;

/** Who sends: anvil's first account. */
const sender = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";

const receiptOf = (hash: Hash.Hash, block: MockChain.WireBlock, isMade: boolean) => ({
  transactionHash: hash,
  transactionIndex: "0x0",
  blockHash: block.hash,
  blockNumber: block.number,
  from: `0x${"a1".repeat(20)}`,
  to: `0x${"b0".repeat(20)}`,
  cumulativeGasUsed: "0x5208",
  gasUsed: "0x5208",
  logs: [],
  logsBloom: "0x",
  status: isMade ? "0x1" : "0x0",
});

export const make = (chainId = 31337) => {
  const chain = MockChain.make({ length: 3 });
  /** What waits for a block, by nonce, and the receipt of what is in one. */
  const pool = new Map<number, Hex.Hex>();
  const receipts = new Map<string, ReturnType<typeof receiptOf>>();
  const sends: Array<Hex.Hex> = [];
  const asked: Array<string> = [];
  const state = {
    /** The fates of the next bytes, one each. The last one stays when it is `always`. */
    fates: [] as Array<Fate>,
    always: undefined as Fate | undefined,
    /** Whether nobody answers any more. */
    down: false,
    /** How many times more it does not count for an account. */
    drops: 0,
    /** Whether its blocks leave the pool alone. */
    stuck: false,
    /** What it does not say of its pool: asked for a hash, or for the count of an account too. */
    hides: undefined as "hashes" | "all" | undefined,
    mined: 0,
  };

  const take = (raw: Hex.Hex): Effect.Effect<Hash.Hash, Transport.Error> => {
    const nonce = parseTransaction(raw).nonce ?? 0;
    if (nonce < state.mined) return Effect.fail(refusal("nonce too low"));
    if (pool.get(nonce) === raw) return Effect.fail(refusal("already known"));
    pool.set(nonce, raw);
    return Effect.succeed(keccak256(raw));
  };
  const send = (raw: Hex.Hex): Effect.Effect<Hash.Hash, Transport.Error> => {
    sends.push(raw);
    const fate = state.fates.shift() ?? state.always;
    if (fate === undefined || fate === "taken") return take(raw);
    if (fate === "never") return Effect.fail(unreachable);
    if (fate === "lost") return Effect.andThen(Effect.ignore(take(raw)), Effect.fail(unreachable));
    if (typeof fate === "object")
      return Effect.andThen(Effect.ignore(take(raw)), Effect.fail(fate));
    return Effect.fail(refusal(fate));
  };
  /** A transaction as a node writes it, in the pool or in a block. */
  const transactionOf = (hash: string) => {
    const waits =
      state.hides === undefined && [...pool.values()].some((raw) => keccak256(raw) === hash);
    const block = receipts.get(hash);
    const raw = sends.find((raw) => keccak256(raw) === hash);
    if (raw === undefined || !(waits || block !== undefined)) return null;
    const { nonce = 0, to = null, value = 0n } = parseTransaction(raw);
    return {
      hash,
      type: "0x2",
      from: sender,
      to,
      nonce: hex(nonce),
      value: `0x${value.toString(16)}`,
      input: "0x",
      gas: "0x5208",
      gasPrice: "0x1",
      maxFeePerGas: "0x1",
      maxPriorityFeePerGas: "0x1",
      chainId: hex(chainId),
      accessList: [],
      blockHash: block?.blockHash ?? null,
      blockNumber: block?.blockNumber ?? null,
      transactionIndex: block === undefined ? null : "0x0",
      yParity: "0x0",
      v: "0x0",
      r: "0x1",
      s: "0x1",
    };
  };

  const answer = (
    method: string,
    params: ReadonlyArray<unknown>,
  ): Effect.Effect<unknown, Transport.Error> => {
    asked.push(method);
    if (state.down) return Effect.fail(unreachable);
    const [first, second] = params;
    switch (method) {
      case "eth_chainId":
        return Effect.succeed(hex(chainId));
      case "eth_sendRawTransaction":
        return send(first as Hex.Hex);
      case "eth_getTransactionCount": {
        if (state.drops > 0) {
          state.drops--;
          return Effect.fail(unreachable);
        }
        let next = state.mined;
        const isTold = second === "pending" && state.hides !== "all";
        while (isTold && pool.has(next)) next++;
        return Effect.succeed(hex(next));
      }
      case "eth_getTransactionByHash":
        return Effect.succeed(transactionOf(String(first)));
      case "eth_getTransactionReceipt":
        return Effect.succeed(receipts.get(String(first)) ?? null);
      case "eth_getCode":
        return Effect.succeed("0x");
      case "eth_getBlockReceipts":
        return Effect.succeed(null);
      default:
        return Effect.sync(() => chain.answer(method, params));
    }
  };

  /**
   * Puts a transaction in the last block, by its hash alone: for a signer that makes hashes up. It
   * reverted when it is not `isMade`.
   */
  const include = (hash: Hash.Hash, isMade = true) =>
    void receipts.set(hash, receiptOf(hash, chain.wireAt(), isMade));
  /** A block, with all of the pool that can be in it. */
  const mine = () => {
    chain.mine();
    if (state.stuck) return;
    for (let raw = pool.get(state.mined); raw !== undefined; raw = pool.get(state.mined)) {
      include(keccak256(raw));
      pool.delete(state.mined++);
    }
  };

  const layer = Layer.merge(
    Layer.succeed(Transport.Transport)(
      Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() => answer(method, params as ReadonlyArray<unknown>)),
      }),
    ),
    Layer.succeed(Block.Interval)("1 second"),
  );

  return {
    state,
    sends,
    include,
    mine,
    /** Loses what waits for a block. */
    forget: () => pool.clear(),
    /** How many times a method was asked. */
    count: (method: string) => asked.filter((one) => one === method).length,
    /** A block every ten seconds, until a fiber is over. */
    until: (fiber: Fiber.Fiber<unknown, unknown>, blocks = 60) =>
      Effect.gen(function* () {
        for (let block = 0; block < blocks && fiber.pollUnsafe() === undefined; block++) {
          yield* TestClock.adjust("10 seconds");
          mine();
        }
      }),
    provide: Effect.provide(layer),
  };
};
