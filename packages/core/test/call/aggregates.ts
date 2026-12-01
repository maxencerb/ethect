import { decodeFunctionData, multicall3Abi } from "viem";
import { type Address, type Hex } from "../../src/index.ts";

/** Where Multicall3 is, on every chain that has it. */
export const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11" as Address.Address;

/** `aggregate3((address,bool,bytes)[])` */
export const AGGREGATE3 = "0x82ad56cb";

/** A block number as a request names it. */
export const hex = (block: bigint) => `0x${block.toString(16)}`;

/** An `eth_call` as the batching reader wrote it. */
export interface Sent {
  readonly to: Address.Address;
  readonly block: unknown;
  /** The targets of the calls of the aggregate, when the request is one: viem reads its calldata. */
  readonly calls: ReadonlyArray<string> | undefined;
  /** Whether the request carried a state override. */
  readonly placed: boolean;
}

/** The calls of an aggregate, as viem reads its calldata. */
export const aggregated = (data: Hex.Hex) =>
  decodeFunctionData({ abi: multicall3Abi, data }).args[0] as ReadonlyArray<{
    readonly target: Address.Address;
    readonly allowFailure: boolean;
    readonly callData: Hex.Hex;
  }>;

/** Every `eth_call` among the requests a node got, in order. */
export const callsOf = (node: {
  readonly requests: ReadonlyArray<{ readonly method: string; readonly params: unknown }>;
}): ReadonlyArray<Sent> =>
  node.requests
    .filter(({ method }) => method === "eth_call")
    .map(({ params }) => {
      const [request, block, override] = params as readonly [
        { readonly to: Address.Address; readonly data: Hex.Hex },
        unknown,
        unknown,
      ];
      return {
        to: request.to,
        block,
        calls: request.data.startsWith(AGGREGATE3)
          ? aggregated(request.data).map(({ target }) => target.toLowerCase())
          : undefined,
        placed: override !== undefined,
      };
    });
