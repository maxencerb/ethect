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
import { wordOf } from "../../internal/integer.ts";
import * as Hash from "../../primitives/Hash.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Log from "../../rpc/shapes/chain/Log.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { EntryPoint } from "../EntryPoint.ts";

/** The topic of the event an entry point logs once an operation ran. Its hash is the next one. */
export const RAN = Hash.keccak256Utf8(
  "UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)",
);

/** The topic of the one it logs when an operation deployed its account. Its hash is the next one. */
export const DEPLOYED = Hash.keccak256Utf8("AccountDeployed(bytes32,address,address,address)");

/**
 * The words of the data of {@link RAN}: the nonce, whether the calls succeeded, the cost, the gas.
 * None where a node cut the data, or wrote what is no digit.
 */
const word = (data: Hex.Hex, index: number) =>
  wordOf(`0x${data.slice(2 + index * 64, 66 + index * 64)}`);

/** The nonce an event {@link RAN} says is used. */
export const nonceIn = (data: Hex.Hex): bigint | undefined => word(data, 0);

/**
 * Whether the calls succeeded, as an event {@link RAN} says it. `undefined` when its data is cut, which
 * proves no failure: whoever is told of one may pay again.
 */
export const succeededIn = (data: Hex.Hex): boolean | undefined => {
  const said = word(data, 1);
  return said === 0n || said === 1n ? said === 1n : undefined;
};

const BEFORE = Hash.keccak256Utf8("BeforeExecution()");
const REVERTED = Hash.keccak256Utf8("UserOperationRevertReason(bytes32,address,uint256,bytes)");
/** From 0.7: a paymaster reverted after the calls, and the entry point undid them. */
const UNPAID = Hash.keccak256Utf8("PostOpRevertReason(bytes32,address,uint256,bytes)");
/** What it says it with: `PostOpReverted(bytes)`, around what the paymaster reverted with. */
const POST_OP_REVERTED = "0xad7954bc";

const NOBODY = `0x${"0".repeat(64)}`;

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
  /** Who paid for its gas, when that was not the account. */
  readonly paymaster?: Address.Address;
  /** What the paymaster reverted with after the calls, `"0x"` for nothing. Only from 0.7. */
  readonly unpaid?: Hex.Hex;
}

/** The last field of an event of the entry point that gives a reason: `nonce, bytes`. */
export const reasonIn = (log: Log.Log | undefined): Hex.Hex | undefined => {
  if (log === undefined) return undefined;
  const read = Result.flatMap(bytesOf(log.data), (data) =>
    decodeParameters([uint256, bytes], data),
  );
  return Result.isSuccess(read) ? (read.success[1] as Hex.Hex) : "0x";
};

/** What a paymaster reverted with, out of what the entry point wraps it in. */
export const unwrapped = (data: Hex.Hex): Hex.Hex => {
  if (!data.startsWith(POST_OP_REVERTED)) return data;
  const read = Result.flatMap(bytesOf(`0x${data.slice(10)}`), (data) =>
    decodeParameters([bytes], data),
  );
  return Result.isSuccess(read) ? (read.success[0] as Hex.Hex) : data;
};

/**
 * What became of an operation, from the logs of its transaction. `undefined` when they do not say
 * it.
 */
export const outcomeOf = (
  logs: ReadonlyArray<Log.Log>,
  entryPoint: Address.Address,
  hash: Hash.Hash,
): Outcome | undefined => {
  const range = rangeOf(logs, entryPoint, hash);
  if (range === undefined) return undefined;
  // UserOperationEvent(hash, sender, paymaster; nonce, success, cost, gas)
  const { topics, data } = logs[range.to - 1]!;
  const success = succeededIn(data);
  if (success === undefined) return undefined;
  const own = logs.slice(range.from, range.to);
  const said = (event: Hash.Hash) =>
    reasonIn(
      own.find(
        ({ address, topics }) =>
          address === entryPoint && topics[0] === event && topics[1] === hash,
      ),
    );
  const [payer, unpaid] = [topics[3], said(UNPAID)];
  return {
    success,
    data: said(REVERTED) ?? "0x",
    logs: range,
    ...(payer !== undefined &&
      payer !== NOBODY && { paymaster: `0x${payer.slice(26)}` as Address.Address }),
    ...(unpaid !== undefined && { unpaid: unwrapped(unpaid) }),
  };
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
