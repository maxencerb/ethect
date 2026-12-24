/** The fields of a transaction, each as the item it is in the RLP list. */
import { Result } from "effect";
import { quoted } from "../../internal/quoted.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Tx from "../../tx/Tx.ts";
import * as Bytes from "../bytes.ts";
import { TransactionError } from "../errors.ts";
import type * as Rlp from "../Rlp.ts";
import type { Unsigned } from "../Transaction.ts";
import { BLOB_VERSION, type Field } from "./layouts.ts";

/** No byte at all: zero, or the `to` of a deployment. */
export const empty = Uint8Array.of();

/** A failure about one field, which `message` names. */
export const invalid = (message: string) =>
  Result.fail(new TransactionError({ reason: "InvalidField", message }));

/**
 * An integer as RLP writes it: big-endian with no leading zero, and zero as no byte at all.
 * `size` is the bytes its field has room for.
 */
export const quantity = (
  name: string,
  value: bigint | number | undefined,
  size: number = 32,
): Result.Result<Uint8Array, TransactionError> => {
  if (value === undefined) return invalid(`${name} is missing`);
  const isInteger = typeof value === "bigint" || Number.isSafeInteger(value);
  const bytes = isInteger && value >= 0 ? Bytes.fromUint(BigInt(value)) : undefined;
  return bytes !== undefined && bytes.length <= size
    ? Result.succeed(bytes)
    : invalid(`${name} is not an unsigned integer its field can hold: ${quoted(value)}`);
};

/** An integer given as hex, whatever zeros it starts with: the `r` and `s` of an authorization. */
const scalar = (name: string, hex: Hex.Hex): Result.Result<Uint8Array, TransactionError> => {
  const digits = Hex.isHex(hex) ? hex.slice(2).replace(/^0+/, "") : undefined;
  return digits === undefined || digits.length > 64
    ? invalid(`${name} is not an integer of 32 bytes in 0x-prefixed hex: ${quoted(hex)}`)
    : Result.succeed(Bytes.fromDigits(digits.length % 2 === 0 ? digits : `0${digits}`));
};

/** Hex of exactly `size` bytes: an address, a storage key. */
export const sized = (
  name: string,
  hex: Hex.Hex,
  size: number,
): Result.Result<Uint8Array, TransactionError> => {
  const bytes = Bytes.sized(hex, size);
  return bytes === undefined
    ? invalid(`${name} is not ${size} bytes of 0x-prefixed hex: ${quoted(hex)}`)
    : Result.succeed(bytes);
};

/**
 * A list, each of its entries written by `write`. A loop that stops at the first failure, where
 * `Result.all` of a `map` would write every entry first.
 */
const each = <A>(
  name: string,
  list: ReadonlyArray<A>,
  write: (name: string, entry: A) => Result.Result<Rlp.Item, TransactionError>,
): Result.Result<ReadonlyArray<Rlp.Item>, TransactionError> => {
  const items: Array<Rlp.Item> = [];
  for (let index = 0; index < list.length; index++) {
    const item = write(`${name}[${index}]`, list[index]!);
    if (Result.isFailure(item)) return Result.fail(item.failure);
    items.push(item.success);
  }
  return Result.succeed(items);
};

const word = (name: string, hex: Hex.Hex) => sized(name, hex, 32);

/** The name of a blob: 32 bytes, the first of them its version (EIP-4844). */
const versioned = (name: string, hex: Hex.Hex): Result.Result<Uint8Array, TransactionError> =>
  Result.flatMap(word(name, hex), (bytes) =>
    hex.startsWith(BLOB_VERSION)
      ? Result.succeed(bytes)
      : invalid(`${name} is no versioned hash, which starts with ${BLOB_VERSION}: ${hex}`),
  );

/** `[address, [storage keys]]`. */
const access = (
  name: string,
  { address, storageKeys }: NonNullable<Tx.Fields["accessList"]>[number],
): Result.Result<Rlp.Item, TransactionError> => {
  const at = sized(`${name}.address`, address, 20);
  if (Result.isFailure(at)) return at;
  return Result.map(each(`${name}.storageKeys`, storageKeys, word), (keys) => [at.success, keys]);
};

/**
 * `[chainId, address, nonce, yParity, r, s]`, each as wide as a node reads it. One no account
 * signed is written too: a chain mines it, and passes over it.
 */
const authorization = (
  name: string,
  signed: NonNullable<Unsigned["authorizationList"]>[number],
): Result.Result<Rlp.Item, TransactionError> =>
  Result.all([
    quantity(`${name}.chainId`, signed.chainId),
    sized(`${name}.address`, signed.address, 20),
    quantity(`${name}.nonce`, signed.nonce, 8),
    quantity(`${name}.yParity`, signed.yParity, 1),
    scalar(`${name}.r`, signed.r),
    scalar(`${name}.s`, signed.s),
  ]);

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
      return each(field, transaction.accessList ?? [], access);
    case "authorizationList":
      return transaction.authorizationList === undefined
        ? invalid(`${field} is missing`)
        : each(field, transaction.authorizationList, authorization);
    case "blobVersionedHashes":
      return transaction.blobVersionedHashes === undefined
        ? invalid(`${field} is missing`)
        : each(field, transaction.blobVersionedHashes, versioned);
    case "gas":
      return quantity(field, transaction.gas, 8);
    default:
      return quantity(field, transaction[field]);
  }
};
