/**
 * The state of the chain, as calls. Read with others, they join the same
 * multicall and are answered at the same block. Read alone, they are the plain
 * `eth_` method.
 */
import { todo } from "../internal/todo.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type { View } from "./Call.ts";

/** A call a later package builds: reading it fails as `todo` does. */
const pending = <A>(name: string): View<A> => todo(name) as never;

export const blockNumber: View<bigint> = pending("Call.blockNumber");
export const timestamp: View<bigint> = pending("Call.timestamp");
export const chainId: View<number> = pending("Call.chainId");
export const baseFee: View<bigint> = pending("Call.baseFee");
export const gasLimit: View<bigint> = pending("Call.gasLimit");
export const balance: (account: Address.Address) => View<bigint> = () => pending("Call.balance");
export const blockHash: (block: bigint) => View<Hash.Hash> = () => pending("Call.blockHash");
