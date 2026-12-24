/**
 * Transactions as a node returns them: signed, with their place in the chain
 * (`null` while pending). {@link schema} is the union of every type; `type`
 * tells them apart.
 */
import {
  Effect,
  identity,
  Option,
  Schema,
  SchemaGetter,
  SchemaTransformation,
  Struct,
} from "effect";
import * as AccessList from "./AccessList.ts";
import * as Address from "../../../primitives/Address.ts";
import * as Authorization from "./Authorization.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { emptyIfAbsent, named, nullish, optional } from "../../../internal/schema.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import type { nullish as Nullish } from "../../Method.ts";

const types = {
  "0x0": "legacy",
  "0x1": "eip2930",
  "0x2": "eip1559",
  "0x3": "eip4844",
  "0x4": "eip7702",
} as const;

/** Transaction types by the name of the EIP that introduced them. */
export const typeSchema = named(types);
export type Type = typeof typeSchema.Type;

const knownType = Schema.decodeUnknownOption(typeSchema);

/** The raw type byte of a transaction type this library has no name for. */
export const unknownTypeSchema = Hex.schema.check(
  Schema.makeFilter((type) => Option.isNone(knownType(type)), {
    expected: "an unknown transaction type",
  }),
);

/** A transaction type by name, or the raw type byte of one this library does not know. */
export const anyTypeSchema = Schema.Union([typeSchema, unknownTypeSchema]);

const typed = <const Wire extends string, const Name extends string>(wire: Wire, name: Name) =>
  named({ [wire]: name } as { readonly [W in Wire]: Name });

/**
 * A nonce, as a `number`. Anyone can send a node a transaction whose nonce is up to 2^64. It is
 * never mined, and the node may keep it in its pool: past 2^53 it reads as the nearest number, so
 * that one transaction does not keep the whole pool from being read.
 */
const nonceSchema = Quantity.schema.pipe(
  Schema.decodeTo(
    Schema.Number.check(
      Schema.isBetween({ minimum: 0, maximum: 2 ** 64 }),
      // `Schema.isInt` stops at 2^53
      Schema.makeFilter((nonce) => Number.isInteger(nonce), {
        expected: "an integer",
        arbitraryConstraint: { number: "integer" },
      }),
    ),
    { decode: SchemaGetter.transform(Number), encode: SchemaGetter.transform(BigInt) },
  ),
);

// What every transaction of a type with a name has.
const base = {
  hash: Hash.schema,
  from: Address.wireSchema,
  to: Schema.NullOr(Address.wireSchema),
  nonce: nonceSchema,
  gas: Quantity.schema,
  value: Quantity.schema,
  input: Hex.schema,
  blockHash: Schema.NullOr(Hash.schema),
  blockNumber: Schema.NullOr(Quantity.schema),
  blockTimestamp: nullish(Quantity.schema),
  transactionIndex: Schema.NullOr(Quantity.numberSchema),
  r: Hex.schema,
  s: Hex.schema,
  v: nullish(Quantity.schema),
};

// EIP-2718 typed transactions sign a parity bit and name their chain.
const envelope = {
  chainId: Quantity.numberSchema,
  yParity: nullish(Quantity.numberSchema),
  // zkSync leaves the list out of a transaction that has none.
  accessList: emptyIfAbsent(AccessList.entrySchema),
};

const fees = {
  maxFeePerGas: Quantity.schema,
  maxPriorityFeePerGas: Quantity.schema,
  // The price actually paid, once mined; nodes fill it in.
  gasPrice: nullish(Quantity.schema),
};

/**
 * A transaction from before typed transactions. Unprotected ones have no
 * `chainId`, and a node that predates types, or keeps to their absence as
 * zkSync does, sends no `type`: it is read as `legacy`.
 */
export const legacySchema = Schema.Struct({
  ...base,
  type: typed("0x0", "legacy").pipe(Schema.withDecodingDefaultKey(Effect.succeed("0x0"))),
  gasPrice: Quantity.schema,
  chainId: nullish(Quantity.numberSchema),
});
export type Legacy = typeof legacySchema.Type;

/** An EIP-2930 transaction: a gas price and an access list. */
export const eip2930Schema = Schema.Struct({
  ...base,
  ...envelope,
  type: typed("0x1", "eip2930"),
  gasPrice: Quantity.schema,
});
export type Eip2930 = typeof eip2930Schema.Type;

/** An EIP-1559 transaction: a fee cap and a priority fee. */
export const eip1559Schema = Schema.Struct({
  ...base,
  ...envelope,
  ...fees,
  type: typed("0x2", "eip1559"),
});
export type Eip1559 = typeof eip1559Schema.Type;

/** An EIP-4844 transaction: it carries blobs, named by their versioned hashes. */
export const eip4844Schema = Schema.Struct({
  ...base,
  ...envelope,
  ...fees,
  type: typed("0x3", "eip4844"),
  to: Address.wireSchema,
  maxFeePerBlobGas: Quantity.schema,
  blobVersionedHashes: Schema.Array(Hash.schema),
});
export type Eip4844 = typeof eip4844Schema.Type;

/** An EIP-7702 transaction: it sets code on the accounts that authorized it. */
export const eip7702Schema = Schema.Struct({
  ...base,
  ...envelope,
  ...fees,
  type: typed("0x4", "eip7702"),
  to: Address.wireSchema,
  authorizationList: Authorization.listSchema,
});
export type Eip7702 = typeof eip7702Schema.Type;

const quantity = Schema.decodeUnknownOption(Quantity.schema);

/** Whether a nonce is more than a number holds: a mark of its type, and no count. */
const isMark = (nonce: unknown) =>
  Option.exists(quantity(nonce), (value) => value > BigInt(Number.MAX_SAFE_INTEGER));

/** The nonce of a type with no name. A mark is read as none: a block is not lost to it. */
const count: Nullish<typeof base.nonce> = Schema.optionalKey(
  Schema.NullishOr(Schema.toEncoded(base.nonce)),
).pipe(
  Schema.decodeTo(
    Schema.optionalKey(base.nonce),
    SchemaTransformation.transformOptional<string, string | null | undefined>({
      decode: Option.filter((nonce): nonce is string => nonce != null && !isMark(nonce)),
      encode: identity,
    }),
  ),
);

/**
 * A transaction of a type this library does not know, such as an L2's deposit
 * transaction. `type` is the raw type byte; extend the schema to read the
 * fields that chain adds.
 *
 * Such a type only shares its `hash`, its sender and its place in the chain
 * with the others. What it does not have, a node leaves out:
 *
 * - a list of calls instead of one (Tempo's `0x76`, the frames of EIP-8141):
 *   no `to`, `value` or `input`, and with some clients no `gas`;
 * - what a sequencer adds to a block (the OP Stack's `0x7d`): no `nonce`, no
 *   `to`;
 * - what nobody signs, or not with one ECDSA key (zkSync's transactions from
 *   L1, both of the above): no `r` and `s`.
 *
 * A nonce that no `number` holds is absent too. It counts nothing: EIP-8250 writes
 * `2^64 - 1` for a key that is used once.
 *
 * `to` is `null` when the node says `null`, as for a deposit that creates a
 * contract, and absent when the node says nothing.
 */
export const unknownSchema = Schema.Struct({
  ...base,
  to: optional(base.to),
  nonce: count,
  gas: nullish(base.gas),
  value: nullish(base.value),
  input: nullish(base.input),
  r: nullish(Hex.schema),
  s: nullish(Hex.schema),
  type: unknownTypeSchema,
});
export type Unknown = typeof unknownSchema.Type;

/** `type` as it is written for one type, `"0x2"` for `eip1559`, and no other way. */
const exactly = <const Wire extends string, const Name extends string>(wire: Wire, name: Name) =>
  Schema.Literal(wire).pipe(
    Schema.decodeTo(Schema.Literal(name), {
      decode: SchemaGetter.transform(() => name),
      encode: SchemaGetter.transform(() => wire),
    }),
  );

/**
 * Any transaction.
 *
 * A union tries its members in turn, and each of the six decodes the fields
 * they share before it reads `type`. So the union starts with a copy of each
 * named type whose `type` is its literal on the wire, by which Effect's union
 * goes straight to the one member: an EIP-7702 transaction no longer decodes
 * as four others first. The six follow for what the copies do not take, a type
 * written with padding (`"0x02"`), no type, and types with no name, and decode
 * as before.
 */
export const schema = Schema.Union([
  legacySchema.mapFields(Struct.assign({ type: exactly("0x0", "legacy") })),
  eip2930Schema.mapFields(Struct.assign({ type: exactly("0x1", "eip2930") })),
  eip1559Schema.mapFields(Struct.assign({ type: exactly("0x2", "eip1559") })),
  eip4844Schema.mapFields(Struct.assign({ type: exactly("0x3", "eip4844") })),
  eip7702Schema.mapFields(Struct.assign({ type: exactly("0x4", "eip7702") })),
  legacySchema,
  eip2930Schema,
  eip1559Schema,
  eip4844Schema,
  eip7702Schema,
  unknownSchema,
]).annotate({
  // what a value that is no object is told, as before the copies, which would be listed by type
  expected: "object",
});
export type Transaction = typeof schema.Type;

// What a transaction gains by being signed and mined.
const signed = [
  "hash",
  "from",
  "blockHash",
  "blockNumber",
  "blockTimestamp",
  "transactionIndex",
  "r",
  "s",
  "v",
] as const;
const signedTyped = [...signed, "yParity"] as const;

/** Any transaction before it is signed, as `eth_fillTransaction` returns it. */
export const unsignedSchema = Schema.Union([
  legacySchema.mapFields(Struct.omit(signed)),
  eip2930Schema.mapFields(Struct.omit(signedTyped)),
  eip1559Schema.mapFields(Struct.omit(signedTyped)),
  eip4844Schema.mapFields(Struct.omit(signedTyped)),
  eip7702Schema.mapFields(Struct.omit(signedTyped)),
]);
export type Unsigned = typeof unsignedSchema.Type;
