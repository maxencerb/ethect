import { Effect } from "effect";
import { encodeFunctionResult, multicall3Abi, toFunctionSelector } from "viem";
import { type Address, type Hex, RpcError, Transport } from "../../src/index.ts";
import * as MockChain from "../harness/mockChain.ts";
import { AGGREGATE3, aggregated, MULTICALL3 } from "./aggregates.ts";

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
  /** What the contracts answer. By default, the last word of the calldata. */
  readonly contract?: (call: Asked) => Answer;
  /** Runs before every request is answered: where a test holds a request, or fails it. */
  readonly before?: (method: string) => Effect.Effect<void, Transport.Error>;
}

/** An address whose every function returns the number of the block it is called at. */
export const HEIGHT = "0x00000000000000000000000000000000000000b1" as Address.Address;

const selectors = {
  getChainId: toFunctionSelector("getChainId()"),
  getBlockNumber: toFunctionSelector("getBlockNumber()"),
  getCurrentBlockTimestamp: toFunctionSelector("getCurrentBlockTimestamp()"),
};

/**
 * A node a test writes, on chain 10, with ten blocks. Its Multicall3 is run by
 * viem, which reads the calldata of `aggregate3` and writes what it returns:
 * the reader's own encoding is checked against it on every request.
 */
export const make = (options: Options = {}) => {
  const { deployed = true, overrides = "taken", contract } = options;
  const chain = MockChain.make({ length: 10, chainId: 10 });
  const requests: Array<{ readonly method: string; readonly params: ReadonlyArray<unknown> }> = [];

  const numberOf = (block: unknown) =>
    typeof block === "string" && block.startsWith("0x") ? Number(block) : Number(chain.at().number);

  /** What the aggregator says of the chain itself. */
  const state = (data: Hex.Hex, block: number): Answer => {
    if (data === selectors.getChainId) return word(10);
    if (data === selectors.getBlockNumber) return word(block);
    if (data === selectors.getCurrentBlockTimestamp) return word(chain.at(block).timestamp);
    return { revert: "0x" };
  };

  const run = (call: Asked): Answer => {
    if (call.to === MULTICALL3) return state(call.data, call.block);
    if (call.to === HEIGHT) return word(call.block);
    return contract?.(call) ?? word(BigInt(`0x${call.data.slice(-64)}`));
  };

  const aggregate = (data: Hex.Hex, block: number) => {
    const calls = aggregated(data);
    if (options.maxCalls !== undefined && calls.length > options.maxCalls) {
      return RpcError.fromWire({ code: -32000, message: "out of gas" });
    }
    return encodeFunctionResult({
      abi: multicall3Abi,
      functionName: "aggregate3",
      result: calls.map(({ target, callData }) => {
        const answer = run({ to: target.toLowerCase() as Address.Address, data: callData, block });
        return typeof answer === "string"
          ? { success: true, returnData: answer }
          : { success: false, returnData: answer.revert };
      }),
    });
  };

  const call = (params: ReadonlyArray<unknown>) => {
    const [{ to, data }, at, override] = params as readonly [
      { readonly to: Address.Address; readonly data: Hex.Hex },
      unknown,
      { readonly [address: string]: { readonly code?: Hex.Hex } } | undefined,
    ];
    if (override !== undefined && overrides === "refused") {
      return RpcError.fromWire({ code: -32602, message: "too many arguments, want at most 2" });
    }
    const block = numberOf(at);
    const placed = overrides === "taken" && override?.[MULTICALL3]?.code !== undefined;
    if (to === MULTICALL3 && !deployed && !placed) return "0x";
    if (to === MULTICALL3 && data.startsWith(AGGREGATE3)) return aggregate(data, block);
    const answer = run({ to, data, block });
    return typeof answer === "string"
      ? answer
      : RpcError.fromWire({ code: 3, message: "execution reverted", data: answer.revert });
  };

  const transport = Transport.Transport.of({
    request: (method, params) =>
      Effect.gen(function* () {
        const given = params as ReadonlyArray<unknown>;
        requests.push({ method, params: given });
        yield* options.before?.(method) ?? Effect.void;
        const answer = method === "eth_call" ? call(given) : chain.answer(method, given);
        if (options.moving) chain.mine();
        return yield* answer instanceof RpcError.RpcError
          ? Effect.fail(answer)
          : Effect.succeed(answer);
      }),
  });

  return {
    chain,
    transport,
    /** Every request the node got, in order. */
    requests: requests as ReadonlyArray<(typeof requests)[number]>,
    /** How many of them called `method`. */
    count: (method: string) => requests.filter((request) => request.method === method).length,
    /** Runs an effect whose transport is this node. */
    provide: <A, E>(effect: Effect.Effect<A, E, Transport.Transport>): Effect.Effect<A, E> =>
      Effect.provideService(effect, Transport.Transport, transport),
  };
};
