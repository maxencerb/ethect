import {
  Effect,
  identity,
  Option,
  Predicate,
  Schema,
  SchemaGetter,
  SchemaTransformation,
} from "effect";
// The types of such fields are declared where they are public, in `Method`: a program names a
// type through the module that declares it, whatever else it imports.
import type { nullish as Nullish, optional as Optional } from "../rpc/Method.ts";
import type * as Hex from "../primitives/Hex.ts";
import * as Quantity from "../primitives/Quantity.ts";
import * as Plain from "./plain.ts";

// Each of these reads a key set to `undefined` as an absent key. Only a provider in the page can
// send one: JSON drops it. What is left out is dropped on the encoded side, before `schema` runs,
// so `schema` decodes the value once.

/**
 * A struct field, or a trailing param, that may be absent. A key set to
 * `undefined` decodes as an absent key, and encoding never writes one.
 */
export const optional = <S extends Schema.Top>(schema: S): Optional<S> =>
  Schema.optionalKey(Schema.UndefinedOr(Schema.toEncoded(schema))).pipe(
    Schema.decodeTo(
      Schema.optionalKey(schema),
      SchemaTransformation.transformOptional<S["Encoded"], S["Encoded"] | undefined>({
        decode: Plain.dropping(Option.filter(Predicate.isNotUndefined), Predicate.isUndefined),
        encode: identity,
      }),
    ),
  );

/**
 * A field some clients or forks leave out and others send as `null`: both
 * decode to an absent key.
 */
export const nullish = <S extends Schema.Top>(schema: S): Nullish<S> =>
  Schema.optionalKey(Schema.NullishOr(Schema.toEncoded(schema))).pipe(
    Schema.decodeTo(
      Schema.optionalKey(schema),
      SchemaTransformation.transformOptional<S["Encoded"], S["Encoded"] | null | undefined>({
        decode: Plain.dropping(Option.filter(Predicate.isNotNullish), Predicate.isNullish),
        encode: identity,
      }),
    ),
  );

/**
 * A key that may be absent. A key set to `undefined` is an absent key both ways: a program
 * may write one in a value it makes, and data may hold one. Neither side is ever given one.
 */
export const absent = <S extends Schema.Top>(schema: S) =>
  Schema.optionalKey(Schema.UndefinedOr(Schema.toEncoded(schema))).pipe(
    Schema.decodeTo(
      Schema.optionalKey(Schema.UndefinedOr(schema)),
      SchemaTransformation.transformOptional<S["Encoded"] | undefined, S["Encoded"] | undefined>({
        decode: Option.filter(Predicate.isNotUndefined),
        encode: Option.filter(Predicate.isNotUndefined),
      }),
    ),
  );

/** A field nothing depends on: an absent key when it is in another shape, and no failure. */
export const unread = <S extends Schema.Top>(schema: S) =>
  Schema.optionalKey(schema.pipe(Schema.catchDecoding(() => Effect.succeedNone)));

/**
 * A list some nodes leave out, or send as `null`, when it has nothing in it:
 * both decode to an empty one.
 */
export const emptyIfAbsent = <Item extends Schema.Top>(item: Item) =>
  Schema.optionalKey(Schema.NullishOr(Schema.Array(Schema.toEncoded(item)))).pipe(
    Schema.decodeTo(
      Schema.Array(item),
      SchemaTransformation.transformOptional<
        ReadonlyArray<Item["Encoded"]>,
        ReadonlyArray<Item["Encoded"]> | null | undefined
      >({
        decode: Plain.dropping(
          (list) => Option.orElseSome(Option.filter(list, Predicate.isNotNullish), () => []),
          Predicate.isNullish,
          () => [],
        ),
        encode: identity,
      }),
    ),
  );

/**
 * A field that is read when it is in the shape of `schema`, and left out otherwise: it never
 * refuses the value it is in. For what a program can do without, and servers write in ways of
 * their own.
 */
export const ifValid = <S extends Schema.Top>(schema: S) =>
  Schema.optionalKey(schema.pipe(Schema.catchDecoding(() => Effect.succeedNone)));

/**
 * A block number or a timestamp that a node writes as a JSON number rather
 * than in hex: a `bigint` all the same, as everywhere else.
 */
export const bigintFromNumber = Schema.Number.pipe(
  Schema.decodeTo(
    Schema.BigInt.check(
      Schema.isBetweenBigInt({ minimum: 0n, maximum: BigInt(Number.MAX_SAFE_INTEGER) }),
    ),
    { decode: SchemaGetter.transform(BigInt), encode: SchemaGetter.transform(Number) },
  ),
);

/** A `bigint` that most nodes write as a quantity, and some as a JSON number. Encoded in hex. */
export const bigCount = Schema.Union([Quantity.schema, bigintFromNumber]);

/** A small number that most nodes write as a quantity, and some as a JSON number. */
export const count = Schema.Union([Quantity.numberSchema, Schema.Number]);

/** Hex as `schema` reads it, which some nodes write with no `0x` in front. */
export const prefixed = <S extends Hex.schema>(schema: S): Schema.decodeTo<S, Schema.String> =>
  Schema.String.pipe(
    Schema.decodeTo(schema, {
      decode: SchemaGetter.transform((hex) => (hex.startsWith("0x") ? hex : `0x${hex}`)),
      encode: SchemaGetter.passthrough({ strict: false }),
    }),
  );

// Hex quantities are compared by value: a node may pad `"0x2"` to `"0x02"`.
const unpadded = (wire: string) => wire.replace(/^0x0+(?=[0-9a-fA-F])/, "0x");

/**
 * Wire literals under readable names, such as a transaction type `"0x2"` known
 * in code as `"eip1559"`.
 */
export const named = <const Names extends { readonly [wire: string]: string }>(
  names: Names,
): Schema.Codec<Names[keyof Names], string> => {
  const wires = Object.fromEntries(Object.entries(names).map(([wire, name]) => [name, wire]));
  return Schema.String.pipe(
    Schema.decodeTo(Schema.Literals(Object.keys(names)), {
      decode: SchemaGetter.transform(unpadded),
      encode: SchemaGetter.passthrough(),
    }),
    Schema.decodeTo(Schema.Literals(Object.values(names)), {
      decode: SchemaGetter.transform((wire) => names[wire]!),
      encode: SchemaGetter.transform((name) => wires[name]!),
    }),
  ) as Schema.Codec<any, any>;
};

// Fails on the first key of an object that a record with `key`s would leave out.
const noStrayKey = (key: Schema.Record.Key) => {
  const fitting = Schema.decodeUnknownOption(
    Schema.Record(key, Schema.Unknown) as never as Schema.Codec<object>,
  );
  return Schema.makeFilter((entries: object) => {
    const kept = Option.getOrElse(fitting(entries), () => ({}));
    const stray = Object.keys(entries).find((key) => !Object.hasOwn(kept, key));
    return stray === undefined || `Unexpected key ${JSON.stringify(stray)}`;
  });
};

/**
 * A record whose every key has to be a `key`. `Schema.Record` leaves out the
 * entries whose key does not fit, in both directions; here one such key fails
 * the record, so nothing a caller passes or a node sends goes missing unseen.
 */
export const record = <Key extends Schema.Record.Key, Value extends Schema.Top>(
  key: Key,
  value: Value,
): Schema.Codec<
  Schema.Record.Type<Key, Value>,
  Schema.Record.Encoded<Key, Value>,
  Schema.Record.DecodingServices<Key, Value>,
  Schema.Record.EncodingServices<Key, Value>
> =>
  // A check sees what is about to be decoded or encoded, keys to leave out
  // included: the first guards decoding, the second encoding.
  Schema.Record(Schema.String, Schema.Unknown)
    .check(noStrayKey(Schema.toEncoded(key)))
    .pipe(
      Schema.decodeTo(
        Schema.Record(key, value).check(noStrayKey(Schema.toType(key))),
        SchemaTransformation.passthrough({ strict: false }) as never,
      ),
    ) as never;
