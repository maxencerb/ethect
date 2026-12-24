/**
 * Proposed versions of ethect's RLP and transaction serialisation, to measure
 * a fix before it is made. Same checks, same failures, same bytes as
 * `src/crypto/Rlp.ts`, `src/crypto/bytes.ts`, `src/crypto/transaction/fields.ts`
 * and `src/crypto/Transaction.ts`. What changes:
 *
 * - RLP measures the whole list first and writes it into one buffer, where
 *   `Rlp.encode` joins a new array at every level and for every prefix.
 * - An integer becomes its bytes through `toString(16)` and a table, where
 *   `Bytes.fromUint` shifts a `bigint` a byte at a time into `unshift`.
 * - Hex digits become bytes through a table, where `Bytes.fromDigits` runs
 *   `parseInt` on a `slice` for each byte inside `Uint8Array.from`.
 * - The fields are read in a loop, without `Result.gen` and `Result.all`.
 */
import { Result } from "effect";
import * as Hex from "@ethect/core/Hex";
import { TransactionError } from "../../../../core/dist/crypto/errors.mjs";

type Item = Uint8Array | ReadonlyArray<Item>;

const empty = Uint8Array.of();

const CODES = (() => {
  const codes = new Uint8Array(128).fill(255);
  for (let digit = 0; digit < 10; digit++) codes[48 + digit] = digit;
  for (let letter = 0; letter < 6; letter++) codes[65 + letter] = codes[97 + letter] = 10 + letter;
  return codes;
})();

/** Digits known to be hex digits, from `start`, two to a byte. */
const fromDigits = (digits: string, start = 0): Uint8Array => {
  const out = new Uint8Array((digits.length - start) / 2);
  for (let index = 0, at = start; index < out.length; index++, at += 2) {
    out[index] = (CODES[digits.charCodeAt(at)]! << 4) | CODES[digits.charCodeAt(at + 1)]!;
  }
  return out;
};

/** As `Bytes.fromUint`: big-endian, no leading zero, zero as no byte. */
export const fromUint = (value: bigint): Uint8Array => {
  if (value <= 0n) return empty;
  const hex = value.toString(16);
  return fromDigits(hex.length % 2 === 0 ? hex : `0${hex}`);
};

/** As `Bytes.sized`. */
const sized = (hex: unknown, size: number): Uint8Array | undefined =>
  Hex.isHex(hex) && hex.length === 2 + size * 2 ? fromDigits(hex, 2) : undefined;

// ------------------------------------------------------------------ RLP

/** How many bytes a length takes, written big-endian with no leading zero. */
const bytesOfLength = (length: number) =>
  length < 0x100 ? 1 : length < 0x10000 ? 2 : length < 0x1000000 ? 3 : 4;
const headerOf = (length: number) => (length <= 55 ? 1 : 1 + bytesOfLength(length));

/** The encoded size of each item, and of each list's payload in the order lists are met. */
const measure = (item: Item, payloads: Array<number>): number => {
  if (item instanceof Uint8Array) {
    return item.length === 1 && item[0]! < 0x80 ? 1 : headerOf(item.length) + item.length;
  }
  const slot = payloads.length;
  payloads.push(0);
  let payload = 0;
  for (const child of item) payload += measure(child, payloads);
  payloads[slot] = payload;
  return headerOf(payload) + payload;
};

const writeHeader = (out: Uint8Array, at: number, offset: 0x80 | 0xc0, length: number): number => {
  if (length <= 55) {
    out[at] = offset + length;
    return at + 1;
  }
  const size = bytesOfLength(length);
  out[at] = offset + 55 + size;
  for (let index = size; index >= 1; index--)
    out[at + index] = (length >>> ((size - index) * 8)) & 0xff;
  return at + 1 + size;
};

const write = (
  item: Item,
  out: Uint8Array,
  at: number,
  payloads: ReadonlyArray<number>,
  cursor: { next: number },
): number => {
  if (item instanceof Uint8Array) {
    if (item.length === 1 && item[0]! < 0x80) {
      out[at] = item[0]!;
      return at + 1;
    }
    const start = writeHeader(out, at, 0x80, item.length);
    out.set(item, start);
    return start + item.length;
  }
  let position = writeHeader(out, at, 0xc0, payloads[cursor.next++]!);
  for (const child of item) position = write(child, out, position, payloads, cursor);
  return position;
};

/** As `Rlp.encode`, after `prefix` bytes (a typed transaction's type). */
export const rlpEncode = (item: Item, prefix: Uint8Array = empty): Uint8Array => {
  const payloads: Array<number> = [];
  const out = new Uint8Array(prefix.length + measure(item, payloads));
  out.set(prefix, 0);
  write(item, out, prefix.length, payloads, { next: 0 });
  return out;
};

// ------------------------------------------------------------------ fields, as in transaction/fields.ts

const MAX_UINT256 = 2n ** 256n - 1n;

const invalid = (message: string) =>
  Result.fail(new TransactionError({ reason: { _tag: "InvalidField" }, message }));

const quantity = (
  name: string,
  value: bigint | number | undefined,
): Result.Result<Uint8Array, TransactionError> => {
  if (value === undefined) return invalid(`${name} is missing`);
  const fits =
    typeof value === "bigint"
      ? value >= 0n && value <= MAX_UINT256
      : Number.isSafeInteger(value) && value >= 0;
  return fits
    ? Result.succeed(fromUint(BigInt(value)))
    : invalid(`${name} is not an unsigned integer its field can hold: ${value}`);
};

const sizedField = (
  name: string,
  hex: string,
  size: number,
): Result.Result<Uint8Array, TransactionError> => {
  const bytes = sized(hex, size);
  return bytes === undefined
    ? invalid(`${name} is not ${size} bytes of 0x-prefixed hex: ${hex}`)
    : Result.succeed(bytes);
};

const accessList = (
  list: ReadonlyArray<{ readonly address: string; readonly storageKeys: ReadonlyArray<string> }>,
) => {
  const out: Array<Item> = [];
  for (let index = 0; index < list.length; index++) {
    const { address, storageKeys } = list[index]!;
    const at = sizedField(`accessList[${index}].address`, address, 20);
    if (Result.isFailure(at)) return at;
    const keys: Array<Uint8Array> = [];
    for (let slot = 0; slot < storageKeys.length; slot++) {
      const key = sizedField(`accessList[${index}].storageKeys[${slot}]`, storageKeys[slot]!, 32);
      if (Result.isFailure(key)) return key;
      keys.push(key.success);
    }
    out.push([at.success, keys]);
  }
  return Result.succeed(out as Item);
};

const item = (transaction: any, field: string): Result.Result<Item, TransactionError> => {
  switch (field) {
    case "to":
      return transaction.to === undefined
        ? Result.succeed(empty)
        : sizedField("to", transaction.to, 20);
    case "data":
      return Result.orElse(Hex.toBytesResult(transaction.data), () => invalid("data is not hex"));
    case "accessList":
      return accessList(transaction.accessList ?? []);
    default:
      return quantity(field, transaction[field]);
  }
};

// ------------------------------------------------------------------ Transaction.ts

type Type = "legacy" | "eip2930" | "eip1559";
const layouts: Readonly<Record<Type, ReadonlyArray<string>>> = {
  legacy: ["nonce", "gasPrice", "gas", "to", "value", "data"],
  eip2930: ["chainId", "nonce", "gasPrice", "gas", "to", "value", "data", "accessList"],
  eip1559: [
    "chainId",
    "nonce",
    "maxPriorityFeePerGas",
    "maxFeePerGas",
    "gas",
    "to",
    "value",
    "data",
    "accessList",
  ],
};
const envelopes: Readonly<Record<Type, Uint8Array>> = {
  legacy: empty,
  eip2930: Uint8Array.of(1),
  eip1559: Uint8Array.of(2),
};
const optional = ["gasPrice", "maxFeePerGas", "maxPriorityFeePerGas", "accessList"] as const;
const isSupported = (type: string): type is Type => Object.hasOwn(layouts, type);

const typeOf = (transaction: any): Result.Result<Type, TransactionError> => {
  const { accessList, gasPrice, maxFeePerGas, maxPriorityFeePerGas } = transaction;
  const priced =
    gasPrice !== undefined && maxFeePerGas === undefined && maxPriorityFeePerGas === undefined;
  const fromFees = priced ? (accessList === undefined ? "legacy" : "eip2930") : "eip1559";
  const type = transaction.type ?? fromFees;
  return isSupported(type)
    ? Result.succeed(type)
    : Result.fail(
        new TransactionError({
          reason: { _tag: "UnsupportedType" },
          message: `A transaction of type ${type} cannot be serialised: only ${Object.keys(layouts).join(", ")} can`,
        }),
      );
};

const refused = (type: Type, transaction: any): string | undefined => {
  const fields: ReadonlyArray<string> = layouts[type];
  const stray = optional.find((name) => transaction[name] !== undefined && !fields.includes(name));
  if (stray !== undefined) return `${stray} is not a field of a transaction of type ${type}`;
  const { chainId, maxFeePerGas, maxPriorityFeePerGas } = transaction;
  if (!Number.isSafeInteger(chainId) || chainId <= 0)
    return `chainId is not a positive integer: ${chainId}`;
  const tipped = maxFeePerGas !== undefined && maxPriorityFeePerGas !== undefined;
  return tipped && maxPriorityFeePerGas > maxFeePerGas
    ? `maxPriorityFeePerGas, ${maxPriorityFeePerGas}, is above maxFeePerGas, ${maxFeePerGas}`
    : undefined;
};

export const encode = (
  transaction: any,
  signature?: { readonly r: bigint; readonly s: bigint; readonly yParity: 0 | 1 },
): Result.Result<Uint8Array, TransactionError> => {
  const type = typeOf(transaction);
  if (Result.isFailure(type)) return Result.fail(type.failure);
  const problem = refused(type.success, transaction);
  if (problem !== undefined) return invalid(problem);
  const items: Array<Item> = [];
  for (const field of layouts[type.success]) {
    const each = item(transaction, field);
    if (Result.isFailure(each)) return Result.fail(each.failure);
    items.push(each.success);
  }
  const chainId = BigInt(transaction.chainId);
  if (signature === undefined) {
    if (type.success === "legacy") items.push(fromUint(chainId), empty, empty);
  } else {
    const yParity = BigInt(signature.yParity);
    const v = type.success === "legacy" ? chainId * 2n + 35n + yParity : yParity;
    for (const [name, value] of [
      ["v", v],
      ["r", signature.r],
      ["s", signature.s],
    ] as const) {
      const each = quantity(name, value);
      if (Result.isFailure(each)) return each;
      items.push(each.success);
    }
  }
  return Result.succeed(rlpEncode(items, envelopes[type.success]));
};

export const serialize = (
  transaction: any,
  signature?: { readonly r: bigint; readonly s: bigint; readonly yParity: 0 | 1 },
): Result.Result<Hex.Hex, TransactionError> =>
  Result.map(encode(transaction, signature), Hex.fromBytes);
