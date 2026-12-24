/**
 * The logs of one operation, among those of the bundle it was in.
 *
 * An entry point checks every operation of a bundle, then runs them one after the other:
 *
 * ```text
 * AccountDeployed, Deposited, …            while it checks them
 * BeforeExecution
 *   …the logs of the first, then UserOperationEvent(first)
 *   …the logs of the second, then UserOperationEvent(second)
 * ```
 *
 * So what an operation logged ends with its own `UserOperationEvent`, and starts after that of
 * the operation before it, or after `BeforeExecution`. The three are looked for at the address of
 * the entry point: any contract may log an event that looks the same.
 */
import * as Hash from "../../primitives/Hash.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Log from "../../rpc/shapes/chain/Log.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { EntryPoint } from "../EntryPoint.ts";

const RAN = Hash.keccak256Utf8(
  "UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)",
);
const BEFORE = Hash.keccak256Utf8("BeforeExecution()");

/** Where logs are among those of a receipt: from the first, up to and without the last. */
export interface Range {
  readonly from: number;
  readonly to: number;
}

/** Where the logs of an operation are. `undefined` when it is not in these logs. */
export const rangeOf = (
  logs: ReadonlyArray<Log.Log>,
  entryPoint: Address.Address,
  hash: Hash.Hash,
): Range | undefined => {
  let from = 0;
  for (let index = 0; index < logs.length; index++) {
    const { address, topics } = logs[index]!;
    if (address !== entryPoint) continue;
    if (topics[0] === RAN && topics[1] === hash) return { from, to: index + 1 };
    if (topics[0] === RAN || topics[0] === BEFORE) from = index + 1;
  }
  return undefined;
};

/**
 * The logs of an operation, out of the receipt of the transaction it was in. The others are of
 * the operations of other accounts: a `Transfer` among them is no transfer of yours. Empty when
 * the operation is not in the receipt.
 */
export const logs = (
  receipt: Receipt.Receipt,
  operation: { readonly entryPoint: EntryPoint; readonly hash: Hash.Hash },
): ReadonlyArray<Log.Log> => {
  const range = rangeOf(
    receipt.logs,
    operation.entryPoint.address,
    operation.hash.toLowerCase() as Hash.Hash,
  );
  return range === undefined ? [] : receipt.logs.slice(range.from, range.to);
};
