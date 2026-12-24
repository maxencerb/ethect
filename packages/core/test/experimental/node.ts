/**
 * A node that runs frame transactions, as far as a program sees: it counts nonces, takes the
 * bytes, simulates calls and gives receipts, in the shapes geth has. What each call does is
 * said by the test, by the address it goes to. Blocks are mined when the test says so.
 */
import { Effect, Redacted } from "effect";
import * as Rlp from "../../src/crypto/Rlp.ts";
import { FrameTx } from "../../src/experimental.ts";
import {
  Address,
  Block,
  type Hash,
  Hex,
  RpcError,
  Transport,
  TransportError,
} from "../../src/index.ts";
import { accounts, ok } from "../crypto/keys.ts";
import * as MockChain from "../harness/mockChain.ts";

export const CHAIN = 1337;
export const [alice, bob] = accounts as [(typeof accounts)[number], (typeof accounts)[number]];
export const key = Redacted.make(alice.hex);

/** What a request ends with when the node does not answer it. */
export const silence = new TransportError.TransportError({
  reason: { _tag: "Unreachable" },
  message: "The node could not be reached",
});

/** An address of one repeated byte. */
export const at = (byte: string) => Address.makeUnsafe(`0x${byte.repeat(20)}`);

const hex = (value: bigint | number) => `0x${value.toString(16)}` as Hex.Hex;

/** What a call to an address does. */
export type Does =
  | {
      readonly execution: bigint;
      readonly state?: bigint;
      /** State it adds and takes back: it needs it, and does not use it. */
      readonly back?: bigint;
    }
  | { readonly reverts: Hex.Hex }
  | { readonly fails: string };

const PLAIN: Does = { execution: 3_000n };

/** The answer of a client that simulates one block a call, with a call that burns beside it. */
const simulated = (block: object, calls: ReadonlyArray<Record<string, string>>, does: Script) => {
  let execution = 0n;
  let state = 0n;
  const answered = calls.map((call) => {
    const gas = call["gas"] === undefined ? undefined : BigInt(call["gas"]);
    // the call that burns fails, out of what it was given
    const burns = call["from"] === call["to"];
    const done: Does = burns ? { execution: gas! } : does(call["to"]!.toLowerCase());
    if ("reverts" in done) {
      return {
        status: "0x0",
        returnData: done.reverts,
        gasUsed: "0x5208",
        logs: [],
        error: { code: 3, message: "execution reverted", data: done.reverts },
      };
    }
    if ("fails" in done) {
      return {
        status: "0x0",
        returnData: "0x",
        gasUsed: "0x5208",
        logs: [],
        error: { code: -32015, message: done.fails },
      };
    }
    const needed = done.execution + (done.state ?? 0n) + (done.back ?? 0n);
    if (!burns && gas !== undefined && gas < needed) {
      return {
        status: "0x0",
        returnData: "0x",
        gasUsed: hex(gas),
        logs: [],
        error: { code: -32015, message: "out of gas" },
      };
    }
    execution += done.execution;
    state += done.state ?? 0n;
    const gasUsed = hex(done.execution + (done.state ?? 0n));
    return !burns
      ? { status: "0x1", returnData: "0x", gasUsed, logs: [] }
      : {
          status: "0x0",
          returnData: "0x",
          gasUsed,
          logs: [],
          error: { code: -32015, message: "invalid opcode: INVALID" },
        };
  });
  return { ...block, gasUsed: hex(execution > state ? execution : state), calls: answered };
};

type Script = (to: string) => Does;

/** The fields of the bytes, in the order EIP-8141 gives them. */
type Bytes = Uint8Array;
type Fields = [
  chainId: Bytes,
  nonceKeys: [],
  nonce: Bytes,
  sender: Bytes,
  frames: Array<
    [mode: Bytes, flags: Bytes, target: Bytes, gas: [Bytes, Bytes], value: Bytes, data: Bytes]
  >,
  fees: [maxFee: Bytes, tip: Bytes],
  blobs: Array<Bytes>,
];

/** What a node says when it takes no transaction. */
const refusal = (message: string) => RpcError.fromWire({ code: -32000, message });

const wireTransaction = (hash: string, raw: Hex.Hex) => {
  const fields = ok(Rlp.decode(ok(Hex.toBytesResult(raw)).slice(1))) as unknown as Fields;
  const [chainId, , nonce, sender, frames, [maxFee, tip], blobs] = fields;
  const number = (bytes: Bytes) => hex(BigInt(`0x0${Hex.fromBytes(bytes).slice(2)}`));
  return {
    type: "0x6",
    hash,
    chainId: number(chainId),
    nonce: number(nonce),
    from: Hex.fromBytes(sender),
    frames: frames.map(([mode, flags, target, [execution, state], value, data]) => ({
      mode: number(mode),
      flags: number(flags),
      target: target.length === 0 ? null : Hex.fromBytes(target),
      executionGas: number(execution),
      stateGas: number(state),
      value: number(value),
      data: Hex.fromBytes(data),
    })),
    maxFee: number(maxFee),
    maxPriorityFeePerGas: number(tip),
    blobVersionedHashes: blobs.map(Hex.fromBytes),
  };
};

export interface Options {
  readonly does?: Script;
  readonly nonce?: number;
  readonly chainId?: number;
  /** What it does of `eth_simulateV1`: nothing, or with too little gas for what is asked. */
  readonly simulates?: "nothing" | "less";
  /** Whether its count of what is pending has what waits in its pool. Some say what is mined. */
  readonly countsPool?: boolean;
}

export const make = ({
  does = () => PLAIN,
  nonce = 0,
  chainId = CHAIN,
  simulates,
  countsPool = true,
}: Options = {}) => {
  const chain = MockChain.make({ length: 10, chainId });
  const pool = new Map<string, Hex.Hex>();
  const mined = new Map<string, { raw: Hex.Hex; block: Block.Head }>();
  type Answer = Effect.Effect<unknown, Transport.Error>;
  const scripted: Array<readonly [method: string, (answer: Answer) => Answer]> = [];
  let later = false;
  let silent = false;
  let refuses: { readonly code: number; readonly message: string } | undefined;
  const requests: Array<readonly [method: string, params: ReadonlyArray<any>]> = [];
  let count = nonce;
  /** What the node took in its pool, and what each one took the place of, in order. */
  const accepted: Array<{ readonly raw: Hex.Hex; readonly instead: Hex.Hex | undefined }> = [];

  const nonces = new Map<Hex.Hex, number>();
  const nonceOf = (raw: Hex.Hex) => {
    const nonce = nonces.get(raw) ?? Number(ok(FrameTx.parseResult(raw)).nonce);
    nonces.set(raw, nonce);
    return nonce;
  };
  /** The nonces another program used. After a reorg, what it sent there is mined again. */
  const others = new Set<number>();
  /** Those of the pool a block can take, nothing missing below them, and the count after it. */
  const ready = () => {
    const found: Array<readonly [hash: string, raw: Hex.Hex]> = [];
    for (let nonce = count; ; nonce += 1) {
      if (others.has(nonce)) continue;
      const next = [...pool].find(([, raw]) => nonceOf(raw) === nonce);
      if (next === undefined) return { found, next: nonce };
      found.push(next);
    }
  };
  /** What a block left behind is in the pool no more. */
  const clean = () => {
    for (const [hash, raw] of pool) if (nonceOf(raw) < count) pool.delete(hash);
  };

  const receiptOf = (hash: string, { raw, block }: { raw: Hex.Hex; block: Block.Head }) => {
    const { proofs, frames, sender } = ok(FrameTx.parseResult(raw));
    let broken = false;
    const statuses = frames.map((frame, index) => {
      const joined = frame.atomic || frames[index - 1]?.atomic === true;
      if (!joined) broken = false;
      if (broken) return 2;
      const done = frame.mode === "verify" ? PLAIN : does(frame.target ?? sender);
      if ("execution" in done) return 1;
      broken = joined;
      return 0;
    });
    const each = [...proofs.map(() => 1), ...statuses];
    return {
      type: "0x6",
      status: each.includes(0) ? "0x0" : "0x1",
      transactionHash: hash,
      transactionIndex: "0x0",
      blockHash: block.hash,
      blockNumber: hex(block.number),
      from: sender,
      to: null,
      contractAddress: null,
      cumulativeGasUsed: "0xc68c",
      gasUsed: "0xc68c",
      effectiveGasPrice: "0x7",
      logs: [],
      logsBloom: `0x${"00".repeat(256)}`,
      payer: sender,
      frameReceipts: each.map((status) => ({
        status: hex(status),
        gasUsed: "0xbb8",
        executionGasUsed: "0xbb8",
        stateGasUsed: "0x0",
        logs: [],
      })),
    };
  };

  const answer = (method: string, params: ReadonlyArray<any>): unknown => {
    switch (method) {
      case "eth_getTransactionCount":
        return hex(params[1] === "pending" && countsPool ? ready().next : count);
      case "eth_getCode":
        return "0x60";
      case "eth_maxPriorityFeePerGas":
        return "0x5f5e100";
      case "eth_getBlockByNumber": {
        const block = chain.answer(method, params);
        return block === null ? null : { ...block, baseFeePerGas: "0x3b9aca00" };
      }
      case "eth_simulateV1":
        return params[0].blockStateCalls.map(({ calls }: any) =>
          simulated(
            chain.wireAt(),
            // what a node has left is what it gives, and it does not say so
            calls.map((call: any) =>
              simulates === "less" && call.gas !== undefined ? { ...call, gas: "0x5208" } : call,
            ),
            does,
          ),
        );
      case "eth_getTransactionByHash": {
        const raw = pool.get(params[0]) ?? mined.get(params[0])?.raw;
        if (raw === undefined) return null;
        const { maxFee, ...rest } = wireTransaction(params[0], raw);
        return { ...rest, [later ? "maxCost" : "maxFee"]: maxFee };
      }
      case "eth_getTransactionReceipt": {
        const found = mined.get(params[0]);
        return found === undefined ? null : receiptOf(params[0], found);
      }
      case "eth_sendRawTransaction": {
        const raw = params[0] as Hex.Hex;
        const nonce = nonceOf(raw);
        const hash = ok(FrameTx.hashResult(ok(FrameTx.parseResult(raw))));
        if (pool.has(hash)) return refusal("already known");
        if (nonce < count || others.has(nonce))
          return refusal(`nonce too low: next nonce ${count}, tx nonce ${nonce}`);
        // one at a nonce: the last one takes the place of the one before it
        const other = [...pool].find(([, each]) => nonceOf(each) === nonce);
        if (other !== undefined) {
          const [price, old] = [raw, other[1]].map((each) => ok(FrameTx.parseResult(each)).maxFee);
          if (price! < old!) return refusal("replacement transaction underpriced");
          pool.delete(other[0]);
        }
        accepted.push({ raw, instead: other?.[1] });
        pool.set(hash, raw);
        return hash;
      }
      default:
        return chain.answer(method, params);
    }
  };

  const node = {
    requests,
    accepted,
    /** The nonce it has nothing at: what is above it waits. */
    expects: () => ready().next,
    /** The bytes that are in a block, by their hash. */
    mined: (): ReadonlyMap<string, Hex.Hex> =>
      new Map([...mined].map(([hash, { raw }]) => [hash, raw])),
    /** The requests of a method, by their params. */
    asked: (method: string) =>
      requests.filter(([name]) => name === method).map(([, params]) => params),
    /** The transactions the node took, in order. */
    taken: () =>
      node.asked("eth_sendRawTransaction").map(([raw]) => ok(FrameTx.parseResult(raw as Hex.Hex))),
    /** What becomes of the next request of a method, of its answer: one for each. */
    next: (method: string, becomes: (answer: Answer) => Answer) =>
      void scripted.push([method, becomes]),
    /** The next transactions are refused, one for each. */
    refuse: (refusal: { readonly code: number; readonly message: string }) =>
      node.next("eth_sendRawTransaction", () => Effect.fail(RpcError.fromWire(refusal))),
    /** From now on, every transaction is refused, or taken again with nothing given. */
    refuseAll: (refusal?: { readonly code: number; readonly message: string }) =>
      void (refuses = refusal),
    /** The next transaction is taken, and its answer is lost. */
    lose: () =>
      node.next("eth_sendRawTransaction", (answer) => Effect.andThen(answer, Effect.fail(silence))),
    /** Nothing that was to become of a request does any more. */
    settle: () => void (scripted.length = 0),
    /** Whether what it is asked is answered. What arrives in between is taken all the same. */
    answers: (does: boolean) => void (silent = !does),
    /** From now on, a field of a transaction has the name of a later text. */
    rename: () => void (later = true),
    /** One more block, with every transaction that waits. */
    mine: () => {
      chain.mine();
      const { found, next } = ready();
      for (const [hash, raw] of found) mined.set(hash, { raw, block: chain.at() });
      count = next;
      clean();
    },
    /** One more block, with a transaction of the account that another program sent. */
    mineAnother: () => {
      chain.mine();
      others.add(count);
      count += 1;
      clean();
    },
    /** One more block, where another transaction took the nonce of what waits. */
    replace: () => {
      chain.mine();
      count += pool.size;
      pool.clear();
    },
    /** The last ones that were mined are in no block again, and the node forgot them. */
    reorganize: (depth = 1) => {
      count = Math.max(nonce, count - depth);
      for (const [hash, { raw }] of mined) {
        if (ok(FrameTx.parseResult(raw)).nonce >= count) mined.delete(hash);
      }
    },
    /** The node has these bytes again. */
    restore: (raw: Hex.Hex) =>
      void pool.set(ok(FrameTx.hashResult(ok(FrameTx.parseResult(raw)))), raw),
    /** The node forgets what waits. */
    forget: () => pool.clear(),
    chain,
    waiting: () => [...pool.keys()] as ReadonlyArray<Hash.Hash>,
    transport: Transport.Transport.of({
      request: (method, params) =>
        Effect.suspend(() => {
          requests.push([method, params as ReadonlyArray<unknown>]);
          const answered: Answer =
            method === "eth_simulateV1" && simulates === "nothing"
              ? Effect.fail(
                  RpcError.fromWire({
                    code: -32601,
                    message: "the method eth_simulateV1 does not exist",
                  }),
                )
              : Effect.suspend(() => {
                  const given = answer(method, params as ReadonlyArray<unknown>);
                  return given instanceof RpcError.RpcError
                    ? Effect.fail(given)
                    : Effect.succeed(given);
                });
          if (refuses !== undefined && method === "eth_sendRawTransaction") {
            return Effect.fail(RpcError.fromWire(refuses));
          }
          if (silent) return Effect.andThen(answered, Effect.fail(silence));
          const at = scripted.findIndex(([name]) => name === method);
          return at === -1 ? answered : scripted.splice(at, 1)[0]![1](answered);
        }),
    }),
    /** Runs a program over the node, whose blocks are looked for every few milliseconds. */
    provide: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.provideService(Transport.Transport, node.transport),
        Effect.provideService(Block.Interval, "5 millis"),
      ),
  };
  return node;
};

/** The same node as another program reaches it, or this one after a reload: nothing is shared. */
export const anew = (node: Node): Node => ({
  ...node,
  provide: (effect) =>
    effect.pipe(
      Effect.provideService(Transport.Transport, Transport.Transport.of({ ...node.transport })),
      Effect.provideService(Block.Interval, "5 millis"),
    ),
});

export type Node = ReturnType<typeof make>;
