import { decodeFunctionData, multicall3Abi } from "viem";
import { type Address, type Hex } from "../../src/index.ts";

/** Where Multicall3 is, on every chain that has it. */
export const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11" as Address.Address;

/** ArbSys: the precompile of an ArbOS chain. */
export const ARBSYS = "0x0000000000000000000000000000000000000064" as Address.Address;

/** The contract of EIP-2935: the hashes of the last 8,191 blocks. */
export const HISTORY = "0x0000f90827f1c53a10cb7a02335b175320002935" as Address.Address;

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
  /** Whether the request placed code at the address it calls, with a state override. */
  readonly placed: boolean;
  /** The fee the call offers, when it offers one: a call that reads the base fee does. */
  readonly fee: string | undefined;
  /** The accounts whose balance a state override sets: who pays that fee. */
  readonly funded: ReadonlyArray<string>;
}

/** The calls of an aggregate, as viem reads its calldata. */
export const aggregated = (data: Hex.Hex) =>
  decodeFunctionData({ abi: multicall3Abi, data }).args[0] as ReadonlyArray<{
    readonly target: Address.Address;
    readonly allowFailure: boolean;
    readonly callData: Hex.Hex;
  }>;

/**
 * Every `eth_call` among the requests a node got, in order. Its addresses are
 * read as a node reads them, in any case: here lowercase, as an `Address` is.
 */
export const callsOf = (node: {
  readonly requests: ReadonlyArray<{ readonly method: string; readonly params: unknown }>;
}): ReadonlyArray<Sent> =>
  node.requests
    .filter(({ method }) => method === "eth_call")
    .map(({ params }) => {
      const [request, block, given] = params as readonly [
        { readonly to: Address.Address; readonly data: Hex.Hex; readonly maxFeePerGas?: string },
        unknown,
        (
          | { readonly [address: string]: { readonly code?: string; readonly balance?: string } }
          | undefined
        ),
      ];
      const override = Object.fromEntries(
        Object.entries(given ?? {}).map(([address, account]) => [address.toLowerCase(), account]),
      );
      const to = request.to.toLowerCase() as Address.Address;
      return {
        to,
        block,
        calls: request.data.startsWith(AGGREGATE3)
          ? aggregated(request.data).map(({ target }) => target.toLowerCase())
          : undefined,
        placed: override[to]?.code !== undefined,
        fee: request.maxFeePerGas,
        funded: Object.keys(override).filter((address) => override[address]?.balance !== undefined),
      };
    });
