import { Effect } from "effect";
import { encodeFunctionResult, multicall3Abi, toFunctionSelector } from "viem";
import { type Address, Call, type Hex, RpcError, Transport } from "../../src/index.ts";
import * as MockChain from "../harness/mockChain.ts";
import { AGGREGATE3, aggregated, ARBSYS, HISTORY, MULTICALL3 } from "./aggregates.ts";

/** A number as a function returns it: one word. */
export const word = (value: bigint | number): Hex.Hex =>
  `0x${value.toString(16).padStart(64, "0")}`;

/** A call as a contract of the node gets it. */
export interface Asked {
  readonly to: Address.Address;
  readonly data: Hex.Hex;
  /** The number of the block the call runs at. */
  readonly block: number;
}

/** What a contract does of a call: the bytes it returns, or the data it reverts with. */
export type Answer = Hex.Hex | { readonly revert: Hex.Hex };

export interface Options {
  /** The id of the chain. Default 10. */
  readonly chainId?: number;
  /** How many blocks the chain has. Default 10. */
  readonly length?: number;
  /** Whether Multicall3 is deployed on the chain. Default `true`. */
  readonly deployed?: boolean;
  /**
   * What the node does of a state override: it runs the call with it, refuses
   * the request, or runs the call as if there were none. Default `"taken"`.
   */
  readonly overrides?: "taken" | "refused" | "ignored";
  /** An aggregate of more calls than this fails as a whole, as a node out of gas does. */
  readonly maxCalls?: number;
  /** Mines a block after every request: what is read at `"latest"` twice is read at two blocks. */
  readonly moving?: boolean;
  /**
   * Whether the chain is ArbOS. There a contract sees the number of an L1
   * block, here the number of its own block plus {@link L1}, `blockhash` knows
   * none of its blocks, and ArbSys answers for both. `"other"` is a chain that
   * is not, and has code of its own at the address of ArbSys.
   */
  readonly arbos?: boolean | "other";
  /** Whether the chain has the contract of EIP-2935, which holds the hashes of its last 8,191 blocks. Default `true`. */
  readonly history?: boolean;
  /** The base fee in the header of every block. None by default: a chain without one. */
  readonly baseFee?: bigint;
  /**
   * What a contract sees as the base fee. `"zeroed"`, the default, is what most
   * nodes do: zero in a call that offers no fee, the true one in a call that
   * offers one and can pay for it. `"echoed"` is zkSync: the true one in a call
   * that offers no fee, and the fee offered in one that does.
   */
  readonly fee?: "zeroed" | "echoed";
  /** What every account holds. By default nobody can be asked for. */
  readonly balance?: bigint;
  /** What the contracts answer. By default, the last word of the calldata. */
  readonly contract?: (call: Asked) => Answer;
  /** Runs before every request is answered: where a test holds a request, or fails it. */
  readonly before?: (
    method: string,
    params: ReadonlyArray<unknown>,
  ) => Effect.Effect<void, Transport.Error>;
}

/** An address whose every function returns the number of the block it is called at. */
export const HEIGHT = "0x00000000000000000000000000000000000000b1" as Address.Address;

/** How far the block number a contract sees is from the true one, on a chain that is ArbOS. */
export const L1 = 1000;

const selectors = {
  getChainId: toFunctionSelector("getChainId()"),
  getBlockNumber: toFunctionSelector("getBlockNumber()"),
  getCurrentBlockTimestamp: toFunctionSelector("getCurrentBlockTimestamp()"),
  getBasefee: toFunctionSelector("getBasefee()"),
  getBlockHash: toFunctionSelector("getBlockHash(uint256)"),
  getEthBalance: toFunctionSelector("getEthBalance(address)"),
  arbChainID: toFunctionSelector("arbChainID()"),
  arbBlockNumber: toFunctionSelector("arbBlockNumber()"),
  arbBlockHash: toFunctionSelector("arbBlockHash(uint256)"),
};

const nothing: Answer = "0x";
const reverted: Answer = { revert: "0x" };

/** A call as `eth_call` takes it, with what this node reads of it. */
interface Called {
  readonly to?: Address.Address;
  readonly data: Hex.Hex;
  readonly maxFeePerGas?: string;
}

type Override = {
  readonly [address: string]: { readonly code?: Hex.Hex; readonly balance?: string };
};

/**
 * A node a test writes, on chain 10 unless it says another. Its Multicall3 is run by viem, which
 * reads the calldata of `aggregate3` and writes what it returns: the reader's
 * own encoding is checked against it on every request.
 */
export const make = (options: Options = {}) => {
  const {
    deployed = true,
    overrides = "taken",
    history = true,
    fee = "zeroed",
    contract,
  } = options;
  const arbos = options.arbos === true;
  const id = options.chainId ?? 10;
  const chain = MockChain.make({ length: options.length ?? 10, chainId: id });
  const requests: Array<{ readonly method: string; readonly params: ReadonlyArray<unknown> }> = [];

  /** The number of the block a request names: by its number, by its hash, or the head. */
  const numberOf = (block: unknown): number => {
    if (typeof block === "string" && block.startsWith("0x")) return Number(block);
    if (typeof block === "object" && block !== null && "blockHash" in block) {
      const found = chain.answer("eth_getBlockByHash", [block.blockHash]) as { number: string };
      chain.calls.pop();
      return Number(found.number);
    }
    return Number(chain.at().number);
  };

  /** The hash of a block, for a contract that holds the last `kept` of them. */
  const hashOf = (asked: bigint, block: number, kept: number): Hex.Hex | undefined =>
    asked < BigInt(block) && BigInt(block) - asked <= BigInt(kept)
      ? chain.at(Number(asked)).hash
      : undefined;

  /** What the aggregator says of the chain itself, in a call that sees `seen` as the base fee. */
  const state = (data: Hex.Hex, block: number, seen: bigint): Answer => {
    if (data === selectors.getChainId) return word(id);
    if (data === selectors.getBlockNumber) return word(arbos ? block + L1 : block);
    if (data === selectors.getCurrentBlockTimestamp) return word(chain.at(block).timestamp);
    if (data === selectors.getBasefee) return options.baseFee === undefined ? reverted : word(seen);
    if (data.startsWith(selectors.getBlockHash)) {
      const kept = arbos ? undefined : hashOf(BigInt(`0x${data.slice(10)}`), block, 256);
      return kept ?? word(0);
    }
    if (data.startsWith(selectors.getEthBalance) && options.balance !== undefined) {
      return word(options.balance);
    }
    return reverted;
  };

  /** ArbSys, where there is one. At that address, most other chains have no code. */
  const arbSys = (data: Hex.Hex, block: number): Answer => {
    if (options.arbos === "other") return contract?.({ to: ARBSYS, data, block }) ?? reverted;
    if (!options.arbos) return nothing;
    if (data === selectors.arbChainID) return word(id);
    if (data === selectors.arbBlockNumber) return word(block);
    if (data.startsWith(selectors.arbBlockHash)) {
      return hashOf(BigInt(`0x${data.slice(10)}`), block, 256) ?? reverted;
    }
    return reverted;
  };

  const run = (call: Asked, seen: bigint): Answer => {
    if (call.to === MULTICALL3) return state(call.data, call.block, seen);
    if (call.to === ARBSYS) return arbSys(call.data, call.block);
    if (call.to === HISTORY) {
      return history ? (hashOf(BigInt(call.data), call.block, 8191) ?? reverted) : nothing;
    }
    if (call.to === HEIGHT) return word(call.block);
    return contract?.(call) ?? word(BigInt(`0x${call.data.slice(-64)}`));
  };

  const aggregate = (data: Hex.Hex, block: number, seen: bigint) => {
    const calls = aggregated(data);
    if (options.maxCalls !== undefined && calls.length > options.maxCalls) {
      return RpcError.fromWire({ code: -32000, message: "out of gas" });
    }
    return encodeFunctionResult({
      abi: multicall3Abi,
      functionName: "aggregate3",
      result: calls.map(({ target, callData }) => {
        const to = target.toLowerCase() as Address.Address;
        const answer = run({ to, data: callData, block }, seen);
        return typeof answer === "string"
          ? { success: true, returnData: answer }
          : { success: false, returnData: answer.revert };
      }),
    });
  };

  const call = (params: ReadonlyArray<unknown>) => {
    const [called, at, given] = params as readonly [Called, unknown, Override | undefined];
    const { data, maxFeePerGas } = called;
    // a node reads an address in any case, and the wire has them in EIP-55. A deployment has none
    const to = (called.to ?? "").toLowerCase() as Address.Address;
    const override =
      given === undefined
        ? undefined
        : Object.fromEntries(
            Object.entries(given).map(([address, account]) => [address.toLowerCase(), account]),
          );
    if (override !== undefined && overrides === "refused") {
      return RpcError.fromWire({ code: -32602, message: "too many arguments, want at most 2" });
    }
    const taken = overrides === "taken" ? override : undefined;
    // a call that offers a fee is paid for by its sender, who has nothing unless an override says so
    const paid = maxFeePerGas !== undefined;
    const funds = Object.entries(taken ?? {}).some(([, account]) => account.balance !== undefined);
    if (paid && !funds) {
      return RpcError.fromWire({ code: -32000, message: "insufficient funds for gas * price" });
    }
    const real = options.baseFee ?? 0n;
    const seen = fee === "echoed" ? (paid ? BigInt(maxFeePerGas) : real) : paid ? real : 0n;
    const block = numberOf(at);
    const placed = taken?.[to]?.code !== undefined;
    if (to === MULTICALL3 && !deployed && !placed) return "0x";
    if (data.startsWith(AGGREGATE3)) return aggregate(data, block, seen);
    const answer = run({ to, data, block }, seen);
    return typeof answer === "string"
      ? answer
      : RpcError.fromWire({ code: 3, message: "execution reverted", data: answer.revert });
  };

  /** A header as the node gives it: with its base fee, where the chain has one. */
  const served = (method: string, given: ReadonlyArray<unknown>) => {
    // every address has a contract, but for ArbSys on a chain that is not ArbOS
    if (method === "eth_getCode") {
      return String(given[0]).toLowerCase() === ARBSYS && !options.arbos ? "0x" : "0xfe";
    }
    if (method === "eth_getBalance" && options.balance !== undefined) {
      return `0x${options.balance.toString(16)}`;
    }
    const answer = chain.answer(method, given);
    const header = method.startsWith("eth_getBlockBy") && answer !== null;
    return header && options.baseFee !== undefined
      ? { ...(answer as object), baseFeePerGas: `0x${options.baseFee.toString(16)}` }
      : answer;
  };

  const transport = Transport.Transport.of({
    request: (method, params) =>
      Effect.gen(function* () {
        const given = params as ReadonlyArray<unknown>;
        requests.push({ method, params: given });
        yield* options.before?.(method, given) ?? Effect.void;
        const answer = method === "eth_call" ? call(given) : served(method, given);
        if (options.moving) chain.mine();
        return yield* answer instanceof RpcError.RpcError
          ? Effect.fail(answer)
          : Effect.succeed(answer);
      }),
  });

  // one reader for the node, as a transport's layer gives one: reads run apart are merged
  const reader = Call.batching();

  return {
    chain,
    transport,
    /** Every request the node got, in order. */
    requests: requests as ReadonlyArray<(typeof requests)[number]>,
    /** How many of them called `method`. */
    count: (method: string) => requests.filter((request) => request.method === method).length,
    /**
     * Runs an effect whose transport is this node, with the reader that batches, as
     * `Transport.layer` gives them. A reader provided inside takes its place.
     */
    provide: <A, E>(
      effect: Effect.Effect<A, E, Transport.Transport | Call.Reader>,
    ): Effect.Effect<A, E> =>
      Effect.provideService(Effect.provide(effect, reader), Transport.Transport, transport),
  };
};
