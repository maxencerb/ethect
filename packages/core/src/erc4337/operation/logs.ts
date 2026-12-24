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
import { Result } from "effect";
import { bytes } from "../../abi/types/hex.ts";
import { uint256 } from "../../abi/types/integers.ts";
import { bytesOf } from "../../abi/codec/hex.ts";
import { decodeParameters } from "../../abi/codec/parameters.ts";
import * as Hash from "../../primitives/Hash.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Log from "../../rpc/shapes/chain/Log.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { EntryPoint } from "../EntryPoint.ts";

/** The topic of the event an entry point logs once an operation ran. Its hash is the next one. */
export const RAN = Hash.keccak256Utf8(
  "UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)",
);

/** The words of its data: the nonce, whether the calls succeeded, the cost, the gas. */
const word = (data: Hex.Hex, index: number) =>
  BigInt(`0x${data.slice(2 + index * 64, 66 + index * 64)}`);

/** The nonce an event {@link RAN} says is used. */
export const nonceIn = (data: Hex.Hex): bigint => word(data, 0);

const BEFORE = Hash.keccak256Utf8("BeforeExecution()");
const REVERTED = Hash.keccak256Utf8("UserOperationRevertReason(bytes32,address,uint256,bytes)");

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

/** What an entry point says of an operation that ran. */
export interface Outcome {
  readonly success: boolean;
  /** What its calls reverted with. `"0x"` when they did not, and when the entry point logs none. */
  readonly data: Hex.Hex;
  readonly logs: Range;
}

/**
 * What became of an operation, from the logs of its transaction. `undefined` when it is not in
 * them.
 */
export const outcomeOf = (
  logs: ReadonlyArray<Log.Log>,
  entryPoint: Address.Address,
  hash: Hash.Hash,
): Outcome | undefined => {
  const range = rangeOf(logs, entryPoint, hash);
  if (range === undefined) return undefined;
  const success = word(logs[range.to - 1]!.data, 1) !== 0n;
  const reverted = logs
    .slice(range.from, range.to)
    .find(
      ({ address, topics }) =>
        address === entryPoint && topics[0] === REVERTED && topics[1] === hash,
    );
  // UserOperationRevertReason(hash, sender; nonce, data)
  const read =
    reverted === undefined
      ? undefined
      : Result.getOrUndefined(
          Result.flatMap(bytesOf(reverted.data), (data) =>
            decodeParameters([uint256, bytes], data),
          ),
        );
  return { success, data: (read?.[1] ?? "0x") as Hex.Hex, logs: range };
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
