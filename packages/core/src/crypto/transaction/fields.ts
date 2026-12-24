/**
 * The fields of a transaction, each as the item it is in the RLP list: an
 * integer, bytes, or the access list.
 */
import { Result } from "effect";
import { maxUint256 } from "../../primitives/Amount.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Tx from "../../tx/Tx.ts";
import * as Bytes from "../bytes.ts";
import { TransactionError } from "../errors.ts";
import type * as Rlp from "../Rlp.ts";
import type { Unsigned } from "../Transaction.ts";

/** A field a transaction of some type lists. */
export type Field =
  | "chainId"
  | "nonce"
  | "gasPrice"
  | "maxPriorityFeePerGas"
  | "maxFeePerGas"
  | "gas"
  | "to"
  | "value"
  | "data"
  | "accessList";

/** No byte at all: zero, or the `to` of a deployment. */
export const empty = Uint8Array.of();

/** A failure about one field, which `message` names. */
export const invalid = (message: string) =>
  Result.fail(new TransactionError({ reason: "InvalidField", message }));

/** An integer as RLP writes it: big-endian with no leading zero, and zero as no byte at all. */
export const quantity = (
  name: string,
  value: bigint | number | undefined,
): Result.Result<Uint8Array, TransactionError> => {
  if (value === undefined) return invalid(`${name} is missing`);
  const fits =
    typeof value === "bigint"
      ? value >= 0n && value <= maxUint256
      : Number.isSafeInteger(value) && value >= 0;
  return fits
    ? Result.succeed(Bytes.fromUint(BigInt(value)))
    : invalid(`${name} is not an unsigned integer its field can hold: ${value}`);
};

/** Hex of exactly `size` bytes: an address, a storage key. */
const sized = (
  name: string,
  hex: Hex.Hex,
  size: number,
): Result.Result<Uint8Array, TransactionError> => {
  const bytes = Bytes.sized(hex, size);
  return bytes === undefined
    ? invalid(`${name} is not ${size} bytes of 0x-prefixed hex: ${hex}`)
    : Result.succeed(bytes);
};

/**
 * An access list as a list of `[address, [storage keys]]`. Loops that stop at
 * the first failure, where `Result.all` of `map`s would build every item first.
 */
const accessList = (
  list: NonNullable<Tx.Fields["accessList"]>,
): Result.Result<Rlp.Item, TransactionError> => {
  const entries: Array<Rlp.Item> = [];
  for (let index = 0; index < list.length; index++) {
    const { address, storageKeys } = list[index]!;
    const at = sized(`accessList[${index}].address`, address, 20);
    if (Result.isFailure(at)) return at;
    const keys: Array<Uint8Array> = [];
    for (let slot = 0; slot < storageKeys.length; slot++) {
      const each = sized(`accessList[${index}].storageKeys[${slot}]`, storageKeys[slot]!, 32);
      if (Result.isFailure(each)) return each;
      keys.push(each.success);
    }
    entries.push([at.success, keys]);
  }
  return Result.succeed(entries);
};

/** One field of a transaction as the item of its list. */
export const item = (
  transaction: Unsigned,
  field: Field,
): Result.Result<Rlp.Item, TransactionError> => {
  switch (field) {
    case "to":
      return transaction.to === undefined ? Result.succeed(empty) : sized("to", transaction.to, 20);
    case "data":
      return Result.orElse(Hex.toBytesResult(transaction.data), () => invalid("data is not hex"));
    case "accessList":
      return accessList(transaction.accessList ?? []);
    default:
      return quantity(field, transaction[field]);
  }
};
