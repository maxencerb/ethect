/**
 * Transactions as bytes: what is hashed to be signed, and what is broadcast.
 *
 * | Type      | Chosen when                        | Serialised as         |
 * | --------- | ---------------------------------- | --------------------- |
 * | `eip1559` | `maxFeePerGas` is set. The default | `0x02 ‖ rlp([...])`   |
 * | `eip2930` | `gasPrice` and an `accessList`     | `0x01 ‖ rlp([...])`   |
 * | `legacy`  | `gasPrice` alone                   | `rlp([...])`, EIP-155 |
 *
 * A `type` that is set is the one used. Any other type is a failure.
 */
import { Result } from "effect";
import type * as Call from "../call/Call.ts";
import * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import type * as Tx from "../tx/Tx.ts";
import * as Bytes from "./bytes.ts";
import { TransactionError } from "./errors.ts";
import * as Rlp from "./Rlp.ts";
import type { Signature } from "./Signature.ts";
import { empty, type Field, invalid, item, quantity } from "./transaction/fields.ts";

export { TransactionError as Error } from "./errors.ts";

/**
 * A transaction before it is signed: a call, the chain it is for, and the
 * fields that carry it. Which fields it has to have depends on its type, so it
 * is checked when the transaction is serialised: one that is missing, or that
 * its type has no place for, is a failure that names it.
 */
export interface Unsigned extends Call.Encoded, Tx.Fields {
  readonly chainId: number;
}

type Type = "legacy" | "eip2930" | "eip1559";

/** The fields of each type, in the order its RLP lists them. */
const layouts: Readonly<Record<Type, ReadonlyArray<Field>>> = {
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

/** The byte a typed transaction starts with (EIP-2718). A legacy one starts with its RLP. */
const envelopes: Readonly<Record<Type, Uint8Array>> = {
  legacy: empty,
  eip2930: Uint8Array.of(1),
  eip1559: Uint8Array.of(2),
};

/** The fields that some types have and others do not. */
const optional = ["gasPrice", "maxFeePerGas", "maxPriorityFeePerGas", "accessList"] as const;

const isSupported = (type: string): type is Type => Object.hasOwn(layouts, type);

/** The type a transaction is serialised as: the one it names, or the one its fees say. */
const typeOf = (transaction: Unsigned): Result.Result<Type, TransactionError> => {
  const { accessList, gasPrice, maxFeePerGas, maxPriorityFeePerGas } = transaction;
  const priced =
    gasPrice !== undefined && maxFeePerGas === undefined && maxPriorityFeePerGas === undefined;
  const fromFees = priced ? (accessList === undefined ? "legacy" : "eip2930") : "eip1559";
  const type = transaction.type ?? fromFees;
  return isSupported(type)
    ? Result.succeed(type)
    : Result.fail(
        new TransactionError({
          reason: "UnsupportedType",
          message: `A transaction of type ${type} cannot be serialised: only ${Object.keys(layouts).join(", ")} can`,
        }),
      );
};

/** What a transaction of `type` cannot be, before any of it is encoded. */
const refused = (type: Type, transaction: Unsigned): string | undefined => {
  const fields: ReadonlyArray<string> = layouts[type];
  const stray = optional.find((name) => transaction[name] !== undefined && !fields.includes(name));
  if (stray !== undefined) return `${stray} is not a field of a transaction of type ${type}`;
  const { chainId, maxFeePerGas, maxPriorityFeePerGas } = transaction;
  if (!Number.isSafeInteger(chainId) || chainId <= 0) {
    return `chainId is not a positive integer: ${chainId}`;
  }
  const tipped = maxFeePerGas !== undefined && maxPriorityFeePerGas !== undefined;
  return tipped && maxPriorityFeePerGas > maxFeePerGas
    ? `maxPriorityFeePerGas, ${maxPriorityFeePerGas}, is above maxFeePerGas, ${maxFeePerGas}`
    : undefined;
};

/**
 * What ends the list. Signed, it is the signature. Not signed, a typed
 * transaction ends with its fields, and a legacy one with its chain id and two
 * zeros: what makes its signature good for that chain only (EIP-155).
 */
const ending = (
  type: Type,
  chainId: bigint,
  signature: Signature | undefined,
): Result.Result<ReadonlyArray<Rlp.Item>, TransactionError> => {
  if (signature === undefined) {
    return Result.succeed(type === "legacy" ? [Bytes.fromUint(chainId), empty, empty] : []);
  }
  const yParity = BigInt(signature.yParity);
  // the `v` of a legacy transaction says the chain along with the parity
  const v = type === "legacy" ? chainId * 2n + 35n + yParity : yParity;
  return Result.all([quantity("v", v), quantity("r", signature.r), quantity("s", signature.s)]);
};

/**
 * The bytes of a transaction. Without a signature they are what is hashed to
 * be signed. With one they are what is broadcast, and their hash is the one
 * the transaction is known by.
 *
 * Written as plain steps rather than `Result.gen`: a signer runs it twice per
 * transaction, and it stops at the first field that fails all the same.
 */
export const encode = (
  transaction: Unsigned,
  signature?: Signature,
): Result.Result<Uint8Array, TransactionError> => {
  const type = typeOf(transaction);
  if (Result.isFailure(type)) return Result.fail(type.failure);
  const problem = refused(type.success, transaction);
  if (problem !== undefined) return invalid(problem);
  const items: Array<Rlp.Item> = [];
  for (const field of layouts[type.success]) {
    const each = item(transaction, field);
    if (Result.isFailure(each)) return Result.fail(each.failure);
    items.push(each.success);
  }
  const end = ending(type.success, BigInt(transaction.chainId), signature);
  if (Result.isFailure(end)) return Result.fail(end.failure);
  items.push(...end.success);
  return Result.succeed(Rlp.encode(items, envelopes[type.success]));
};

/** The bytes of a transaction as hex: see {@link encode}. */
export const serialize = (
  transaction: Unsigned,
  signature?: Signature,
): Result.Result<Hex.Hex, TransactionError> =>
  Result.map(encode(transaction, signature), Hex.fromBytes);

/** What is signed: the hash of the transaction serialised without a signature. */
export const digest = (transaction: Unsigned): Result.Result<Hash.Hash, TransactionError> =>
  Result.map(encode(transaction), Hash.keccak256);

/** The hash a signed transaction is known by: the hash of its bytes. */
export const hash = (raw: Hex.Hex): Result.Result<Hash.Hash, Hex.InvalidHexError> =>
  Result.map(Hex.toBytesResult(raw), Hash.keccak256);
