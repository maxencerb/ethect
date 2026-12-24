/**
 * What a signer answered, as JSON data, and as text: for local storage, a cookie, a row of a
 * database, or a field of data a framework keeps.
 *
 * ```text
 * {"_tag":"Transactions","hashes":["0x…"],"nonces":[7],"fields":[{"nonce":7,"gas":"0x5208",
 *  "maxFeePerGas":"0x4a817c800","maxPriorityFeePerGas":"0x3b9aca00"}],
 *  "contents":["0x…"],"calls":[{"to":"0x…","data":"0x","value":"0x1"}],"from":"0x…","chainId":1}
 * {"_tag":"Handle","kind":"eip5792","id":"0x…","from":"0x…","chainId":1}
 * ```
 *
 * It is the pending as it is, each `bigint` written as the hex quantity a node writes
 * (`JSON.stringify` alone throws on one), and each address in its EIP-55 form, as every
 * address is written. Reading takes an address in any case: what was stored lowercase
 * before still reads.
 */
import { Option, Predicate, Schema, SchemaTransformation } from "effect";
import * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import * as Quantity from "../primitives/Quantity.ts";
import * as AccessList from "../rpc/shapes/chain/AccessList.ts";
import type { Pending, pendingSchema } from "./Tx.ts";

/** A count that JSON holds as a number: a nonce, a chain id. */
const Count = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
);

/**
 * A key that may be absent. A key set to `undefined` is an absent key both ways: a program
 * may write one in a pending, and data may hold one. Neither side is ever given one.
 */
const absent = <S extends Schema.Top>(schema: S) =>
  Schema.optionalKey(Schema.UndefinedOr(Schema.toEncoded(schema))).pipe(
    Schema.decodeTo(
      Schema.optionalKey(Schema.UndefinedOr(schema)),
      SchemaTransformation.transformOptional<S["Encoded"] | undefined, S["Encoded"] | undefined>({
        decode: Option.filter(Predicate.isNotUndefined),
        encode: Option.filter(Predicate.isNotUndefined),
      }),
    ),
  );

/** What one transaction went out with. What its signer did not say is absent. */
const Fields = Schema.Struct({
  nonce: absent(Count),
  gas: absent(Quantity.schema),
  maxFeePerGas: absent(Quantity.schema),
  maxPriorityFeePerGas: absent(Quantity.schema),
  gasPrice: absent(Quantity.schema),
  accessList: absent(AccessList.schema),
  type: absent(Schema.String),
});

/** A call as it was signed. One that deploys has no target: `null`, as the target of its transaction is. */
const Signed = Schema.Struct({
  to: Schema.NullOr(Address.wireSchema).pipe(
    Schema.decodeTo(
      Schema.UndefinedOr(Schema.toType(Address.wireSchema)),
      SchemaTransformation.transform({
        decode: (to) => to ?? undefined,
        encode: (to) => to ?? null,
      }),
    ),
  ),
  data: Hex.schema,
  value: Quantity.schema,
});

const Stored = Schema.Union([
  Schema.Struct({
    _tag: Schema.Literal("Transactions"),
    hashes: Schema.Array(Hash.schema),
    others: absent(Schema.Array(Schema.Array(Hash.schema))),
    nonces: absent(Schema.Array(Count)),
    fields: absent(Schema.Array(Fields)),
    contents: absent(Schema.Array(Hash.schema)),
    calls: absent(Schema.Array(Signed)),
    from: Address.wireSchema,
    chainId: Count,
  }),
  Schema.Struct({
    _tag: Schema.Literal("Handle"),
    kind: Schema.String,
    id: Schema.String,
    from: Address.wireSchema,
    chainId: Count,
  }),
]);

// The data it encodes to is the one `pendingSchema.Encoded` says.
const checked: Schema.Codec<typeof Stored.Type, pendingSchema.Encoded> = Stored;

/**
 * A pending, decoded from JSON data. Its keys are written in the order of the fields of its
 * type, which is the order a signer builds a pending in.
 *
 * Encoding takes a key set to `undefined`, which a program without `exactOptionalPropertyTypes`
 * may write in a pending. Decoding never gives one: what it gives is a {@link Pending}.
 */
export const schema = checked as pendingSchema;

const Text = Schema.fromJsonString(schema);
const read = Schema.decodeUnknownOption(Text);
const write = Schema.encodeOption(Text);

/** What the schema refuses as it is, written all the same: `JSON.stringify` with hex quantities. */
const asItIs = (pending: Pending) =>
  JSON.stringify(pending, (_key, value: unknown) =>
    typeof value === "bigint" ? `0x${value.toString(16)}` : value,
  );

/**
 * A pending as text: `JSON.stringify` of what the schema encodes it to. It cannot fail. What
 * the schema refuses, such as a chain id that is no count or a negative fee, which no signer
 * gives, is written as it is, and {@link fromJson} reads none from it.
 */
export const toJson = (pending: Pending): string =>
  Option.getOrElse(write(pending), () => asItIs(pending));

/**
 * The pending a text holds. It never fails: nothing stored, and what is no
 * pending, are none. It reads what {@link toJson} wrote, what it wrote before
 * addresses were checksummed, and what `JSON.stringify` wrote of a pending
 * before one held its fees. Its addresses are lowercase, read in any case.
 */
export const fromJson = (text: string | null | undefined): Option.Option<Pending> => read(text);
