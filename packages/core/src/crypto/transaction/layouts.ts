/**
 * What each type of transaction is made of. A type is one row here, its fields in the order its
 * RLP lists them, and one writer and one reader for each field no other type has.
 *
 * | Type      | Chosen when                          | Serialised as                    |
 * | --------- | ------------------------------------ | -------------------------------- |
 * | `eip4844` | `blobVersionedHashes` is set         | `0x03 ‖ rlp([...])`              |
 * | `eip7702` | `authorizationList` is set           | `0x04 ‖ rlp([...])`              |
 * | `eip1559` | `maxFeePerGas` is set. The default   | `0x02 ‖ rlp([...])`              |
 * | `eip2930` | `gasPrice` and an `accessList`       | `0x01 ‖ rlp([...])`              |
 * | `legacy`  | `gasPrice` alone                     | `rlp([...])`, EIP-155 or before  |
 *
 * A `type` that is set is the one used.
 */
import { Result } from "effect";
import { quoted } from "../../internal/quoted.ts";
import { TransactionError } from "../errors.ts";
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
  | "accessList"
  | "maxFeePerBlobGas"
  | "blobVersionedHashes"
  | "authorizationList";

export type Type = "legacy" | "eip2930" | "eip1559" | "eip4844" | "eip7702";

/** What the name of a blob starts with: the version of its commitment. EIP-4844 has this one. */
export const BLOB_VERSION = "0x01";

interface Layout {
  /** The byte before the list (EIP-2718). A legacy transaction starts with its list. */
  readonly envelope: Uint8Array;
  readonly fields: ReadonlyArray<Field>;
}

/** What every type since EIP-1559 starts with. */
const capped = [
  "chainId",
  "nonce",
  "maxPriorityFeePerGas",
  "maxFeePerGas",
  "gas",
  "to",
  "value",
  "data",
  "accessList",
] as const;

export const layouts: Readonly<Record<Type, Layout>> = {
  legacy: {
    envelope: Uint8Array.of(),
    fields: ["nonce", "gasPrice", "gas", "to", "value", "data"],
  },
  eip2930: {
    envelope: Uint8Array.of(1),
    fields: ["chainId", "nonce", "gasPrice", "gas", "to", "value", "data", "accessList"],
  },
  eip1559: { envelope: Uint8Array.of(2), fields: capped },
  eip4844: {
    envelope: Uint8Array.of(3),
    fields: [...capped, "maxFeePerBlobGas", "blobVersionedHashes"],
  },
  eip7702: { envelope: Uint8Array.of(4), fields: [...capped, "authorizationList"] },
};

/** The type the first byte of a transaction says (EIP-2718), or `undefined` for none of these. */
export const typeOfByte = (first: number): Type | undefined =>
  // a legacy transaction starts with its list
  first >= 0xc0
    ? "legacy"
    : (Object.keys(layouts) as Array<Type>).find((type) => layouts[type].envelope[0] === first);

/** The fields that some types have and others do not. */
const optional = [
  "gasPrice",
  "maxFeePerGas",
  "maxPriorityFeePerGas",
  "accessList",
  "maxFeePerBlobGas",
  "blobVersionedHashes",
  "authorizationList",
] as const;

/** What a transaction of some types has to list at least one of, and be sent to an account with. */
const needed = { eip4844: "blobVersionedHashes", eip7702: "authorizationList" } as const;

/** A type that is none of the table. `what` is what cannot be done with it. */
export const unsupported = (type: string, what: "serialised" | "read") =>
  Result.fail(
    new TransactionError({
      reason: { _tag: "UnsupportedType" },
      message: `A transaction of type ${quoted(type)} cannot be ${what}: only ${Object.keys(layouts).join(", ")} can`,
    }),
  );

const isSupported = (type: string): type is Type => Object.hasOwn(layouts, type);

/** The type its fields say, when a transaction names none. */
const typeOfFields = (transaction: Unsigned): Type => {
  const { accessList, authorizationList, blobVersionedHashes } = transaction;
  const { gasPrice, maxFeePerGas, maxPriorityFeePerGas } = transaction;
  if (blobVersionedHashes !== undefined) return "eip4844";
  if (authorizationList !== undefined) return "eip7702";
  const priced =
    gasPrice !== undefined && maxFeePerGas === undefined && maxPriorityFeePerGas === undefined;
  return priced ? (accessList === undefined ? "legacy" : "eip2930") : "eip1559";
};

/** Why no transaction of `type` can be this one, whatever each of its fields holds. */
export const problemOf = (type: Type, transaction: Unsigned): string | undefined => {
  const fields: ReadonlyArray<string> = layouts[type].fields;
  const stray = optional.find((name) => transaction[name] !== undefined && !fields.includes(name));
  if (stray !== undefined) return `${stray} is not a field of a transaction of type ${type}`;
  const { chainId, maxFeePerGas, maxPriorityFeePerGas, to } = transaction;
  if (chainId === undefined) {
    // before EIP-155, a signature was good for every chain
    if (type !== "legacy") return `chainId is missing: a transaction of type ${type} has one`;
  } else if (!Number.isSafeInteger(chainId) || chainId <= 0) {
    return `chainId is not a positive integer: ${quoted(chainId)}`;
  }
  if (type === "eip4844" || type === "eip7702") {
    const list = needed[type];
    if (to === undefined) return `to is missing: a transaction of type ${type} creates no contract`;
    if (transaction[list]?.length === 0) return `${list} is empty`;
  }
  return maxFeePerGas !== undefined &&
    maxPriorityFeePerGas !== undefined &&
    maxPriorityFeePerGas > maxFeePerGas
    ? `maxPriorityFeePerGas, ${quoted(maxPriorityFeePerGas)}, is above maxFeePerGas, ${maxFeePerGas}`
    : undefined;
};

/**
 * The type a transaction is serialised as, the one it names or the one its fields say, or why it is
 * of none. Whether each number fits its field is found where the fields are written.
 */
export const typeOf = (transaction: Unsigned): Result.Result<Type, TransactionError> => {
  const type = transaction.type ?? typeOfFields(transaction);
  if (!isSupported(type)) return unsupported(type, "serialised");
  const problem = problemOf(type, transaction);
  return problem === undefined
    ? Result.succeed(type)
    : Result.fail(new TransactionError({ reason: { _tag: "InvalidField" }, message: problem }));
};
