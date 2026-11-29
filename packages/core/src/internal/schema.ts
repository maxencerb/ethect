import { identity, Option, Predicate, Schema, SchemaGetter, SchemaTransformation } from "effect";

/** A struct field, or a trailing param, that may be absent. */
export const optional = <S extends Schema.Top>(schema: S): Schema.optionalKey<S> =>
  Schema.optionalKey(schema);

/** The type of a {@link nullish} field, under a name: the types built on it stay short. */
export interface nullish<S extends Schema.Top> extends Schema.decodeTo<
  Schema.optionalKey<Schema.toType<S>>,
  Schema.optionalKey<Schema.NullOr<S>>
> {}

/**
 * A field some clients or forks leave out and others send as `null`: both
 * decode to an absent key.
 */
export const nullish = <S extends Schema.Top>(schema: S): nullish<S> =>
  optional(Schema.NullOr(schema)).pipe(
    Schema.decodeTo(
      optional(Schema.toType(schema)),
      SchemaTransformation.transformOptional<S["Type"], S["Type"] | null>({
        decode: Option.filter(Predicate.isNotNull),
        encode: identity,
      }),
    ),
  );

/**
 * A list some nodes leave out, or send as `null`, when it has nothing in it:
 * both decode to an empty one.
 */
export const emptyIfAbsent = <Item extends Schema.Top>(item: Item) =>
  optional(Schema.NullOr(Schema.Array(item))).pipe(
    Schema.decodeTo(
      Schema.Array(Schema.toType(item)),
      SchemaTransformation.transformOptional<
        ReadonlyArray<Item["Type"]>,
        ReadonlyArray<Item["Type"]> | null
      >({
        decode: (list) => Option.orElseSome(Option.filter(list, Predicate.isNotNull), () => []),
        encode: identity,
      }),
    ),
  );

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
