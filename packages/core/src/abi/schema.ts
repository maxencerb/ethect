/**
 * The Schema of a type, built when it is asked for: a program that never asks
 * ships no Schema. And a type of a Schema a program built on one.
 *
 * The Schema of a type is a `Schema.Codec<T, Abi.Value>`: its encoded side is
 * the plain ABI value, which `Schema.toCodecJson` writes as JSON (a `bigint` as
 * a decimal string). It checks what the type's codec checks, by asking it.
 */
import {
  Cause,
  Effect,
  Exit,
  Order,
  Predicate,
  Result,
  Schema,
  type SchemaAST,
  SchemaGetter,
  SchemaIssue,
} from "effect";
import type { Fields, Value } from "./Abi.ts";
import { layoutOf, NOT_A_TYPE } from "./codec/layout.ts";
import {
  type Codec,
  codecOf,
  type Failure,
  isFailure,
  isStop,
  isType,
  type Layout,
  make,
  Refusal,
  type Type,
} from "./Type.ts";
import { refused } from "./types/make.ts";

/** The annotation of a type's Schema at its encoded end: the type it was built of. */
const annotation = "@ethect/core/Abi/Type";

/** The Schema of each type asked about, kept: a type does not change. */
const schemas = new WeakMap<object, Schema.Top>();

/** What an error says: its message, or its text. */
const messageOf = (error: unknown): string =>
  Predicate.hasProperty(error, "message") && Predicate.isString(error.message)
    ? error.message
    : String(error);

/** Why a codec gave no value: its refusal, or what the failure of a type of your own says. */
const reasonOf = (stop: Refusal | Failure<unknown>): string =>
  isFailure(stop) ? messageOf(stop.error) : stop.message;

/** The checks that {@link fits} made: a value one of them refuses is out of the range of its type. */
const ranges = new WeakSet<object>();

/**
 * A whole number within bounds, which Schema's arbitraries read, and the JSON Schema of a `number`:
 * JSON has none for a `bigint`, which is written as text.
 */
const fits = <N extends bigint | number>(
  name: string,
  order: Order.Order<N>,
  minimum: N,
  maximum: N,
) => {
  const check = Schema.makeFilter<N>(
    (value) => (value >= minimum && value <= maximum) || `${value} does not fit in ${name}`,
    {
      expected: name,
      arbitraryConstraint: { order, minimum, maximum },
      ...(typeof minimum === "number" && {
        toJsonSchema: () => ({ minimum, maximum: Number(maximum) }),
      }),
    },
  );
  ranges.add(check);
  return check;
};

/** Whether an issue is a number out of the range of its type, wherever it is in the value. */
const isOutOfRange = (issue: SchemaIssue.Issue): boolean => {
  switch (issue._tag) {
    case "Filter":
      return ranges.has(issue.filter) || isOutOfRange(issue.issue);
    case "Encoding":
    case "Pointer":
      return isOutOfRange(issue.issue);
    case "Composite":
      return issue.issues.some(isOutOfRange);
    default:
      return false;
  }
};

/**
 * `0x`, then hex digits: `digits` says how many. The digits are lowercase when `lower`, and
 * of either case otherwise; the prefix is lowercase either way. What the Schema generates is
 * lowercase, as what it decodes is. Schema writes a pattern into a JSON Schema only when it has
 * the flag `u`.
 */
const matching = (
  at: Schema.Annotations.Annotations,
  digits: (digit: string) => string,
  expected: string,
  lower: boolean,
) =>
  // annotated before its check: an annotation given after a check is the check's
  Schema.String.annotate(at).check(
    Schema.isPattern(new RegExp(`^0x${digits(lower ? "[0-9a-f]" : "[0-9a-fA-F]")}$`, "u"), {
      expected,
      arbitraryConstraint: { patterns: [{ source: `^0x${digits("[0-9a-f]")}$`, flags: "" }] },
    }),
  );

/**
 * The Schema of an elementary type, with the checks of its codec written as Schema's own:
 * bounds and patterns, which `Arbitrary` reads, and a JSON Schema the patterns. Annotated at its
 * encoded end.
 */
const elementary = (type: Type<any, any>, layout: Layout): Schema.Top => {
  const at = { [annotation]: type };
  switch (layout.kind) {
    case "uint":
    case "int": {
      const signed = layout.kind === "int";
      const bits = BigInt(layout.bits);
      const [minimum, maximum] = signed
        ? [-(2n ** (bits - 1n)), 2n ** (bits - 1n) - 1n]
        : [0n, 2n ** bits - 1n];
      const stored = Schema.BigInt.annotate(at).check(
        fits(layout.signature, Order.BigInt, minimum, maximum),
      );
      if (layout.bits > 48) return stored;
      // within 48 bits, an integer is a number, and a safe one
      return stored.pipe(
        Schema.decodeTo(
          Schema.Number.check(
            Schema.isInt(),
            fits(layout.signature, Order.Number, Number(minimum), Number(maximum)),
          ),
          { decode: SchemaGetter.transform(Number), encode: SchemaGetter.transform(BigInt) },
        ),
      );
    }
    case "bool":
      return Schema.Boolean.annotate(at);
    case "string":
      return Schema.String.annotate(at);
    case "address":
      return matching(
        at,
        (digit) => `${digit}{40}`,
        "an address made by `Address.make` or `Address.makeUnsafe`",
        true,
      ).pipe(Schema.brand("Address"));
    case "bytes":
      return matching(at, (digit) => `(?:${digit}{2})*`, "hex of whole bytes", false);
    case "fixedBytes":
      return matching(
        at,
        (digit) => `${digit}{${layout.size * 2}}`,
        `${layout.size} ${layout.size === 1 ? "byte" : "bytes"} of hex`,
        false,
      );
    default:
      return Schema.Never.annotate(at);
  }
};

/**
 * The codec's checks of a value, as a Schema check. A value that makes a function of a type
 * of your own throw is none of its values: the check asks, it encodes nothing.
 */
const checked = (codec: Codec<unknown, unknown>) =>
  Schema.makeFilter<unknown>((value) => {
    try {
      const plain = codec.toPlain(value);
      return isStop(plain) ? reasonOf(plain) : true;
    } catch (thrown) {
      return messageOf(thrown);
    }
  });

/**
 * One way of a type of your own, as a Schema getter: a function of `Abi.map` gives the value,
 * one of `Abi.mapOrFail` a `Result`, whose failure is an issue with the error's message.
 */
const step = (run: (value: any) => unknown, fails: boolean) =>
  SchemaGetter.transformEffect((value: unknown) => {
    const out = run(value);
    if (!fails) return Effect.succeed(out);
    const result = out as Result.Result<unknown, unknown>;
    return Result.isSuccess(result)
      ? Effect.succeed(result.success)
      : Effect.fail(new SchemaIssue.InvalidValue({ message: messageOf(result.failure) }, value));
  });

/** A type built on `from`'s: `decode` makes its value of `from`'s, `encode` gives `from`'s back. */
const transformed = (
  from: Schema.Top,
  codec: Codec<unknown, unknown>,
  decode: (value: any) => unknown,
  encode: (value: any) => unknown,
  fails: boolean,
): Schema.Top =>
  from.pipe(
    Schema.decodeTo(Schema.Unknown.check(checked(codec)), {
      decode: step(decode, fails),
      encode: step(encode, fails),
    }),
  );

// A transformation keeps the schema it starts from as the last link of its encoding.
const encodedEnd = (ast: SchemaAST.AST): SchemaAST.AST => {
  let end = ast;
  while (end.encoding !== undefined) end = end.encoding[end.encoding.length - 1]!.to;
  return end;
};

const typeAt = (ast: SchemaAST.AST): Type<any, any> | undefined =>
  encodedEnd(ast).annotations?.[annotation] as Type<any, any> | undefined;

const build = (type: Type<any, any>): Schema.Top => {
  const codec = codecOf(type) as Codec<unknown, unknown>;
  const { source, layout } = codec;
  switch (source.kind) {
    case "elementary":
      return elementary(type, layout);
    case "struct": {
      const fields = source.fields as Fields;
      return Schema.Struct(
        Object.fromEntries(Object.keys(fields).map((name) => [name, schema(fields[name]!)])),
      ).annotate({ [annotation]: type });
    }
    case "tuple":
      return Schema.Tuple(source.items.map((item) => schema(item))).annotate({
        [annotation]: type,
      });
    case "array": {
      const items = Schema.Array(schema(source.item)).annotate({ [annotation]: type });
      return source.length === undefined
        ? items
        : items.check(Schema.isBetweenLength(source.length, source.length));
    }
    case "map":
      return transformed(schema(source.from), codec, source.decode, source.encode, source.fails);
    case "class":
      // an instance holds its fields: the struct's Schema reads them off it
      return transformed(schema(source.struct), codec, source.make, (value) => value, false);
    case "oneOf":
      // what it encodes with: the first type
      return schema(source.types[0]!);
    case "schema":
      return source.schema as Schema.Top;
    case "invalid":
      return Schema.Never.annotate({ [annotation]: type });
  }
};

/**
 * The Schema of a type: from the value a program uses to the plain ABI value.
 * Built the first time it is asked for, then kept.
 *
 * ```ts
 * const Pool = Schema.Struct({ name: Schema.String, fee: Abi.schema(Abi.uint24) });
 * Schema.is(Abi.schema(Abi.uint24)); // a whole number from 0 to 16777215
 * ```
 */
export const schema = <T, E>(type: Type<T, E>): Schema.Codec<T, Value> => {
  const known = schemas.get(type);
  if (known !== undefined) return known as never;
  const made = isType(type) ? build(type) : Schema.Never;
  schemas.set(type, made);
  return made as never;
};

// `fromSchema` names its argument `schema`
const schemaOf = schema;

/** What a Schema refused a value for: its issue, or what a transformation threw. */
const refusalOf = (cause: Cause.Cause<unknown>): Refusal => {
  const error = Cause.squash(cause);
  const tooLarge = Schema.isSchemaError(error) && isOutOfRange(error.issue);
  return new Refusal(
    error instanceof Error ? error.message : String(error),
    tooLarge ? "OutOfRange" : "InvalidValue",
  );
};

/**
 * A type of a Schema built on the Schema of a type: a Schema transformation, a
 * brand, a check. It is laid out as the type it is built on, and its values go
 * through the Schema both ways: the program ships Schema.
 *
 * ```ts
 * const UsdcAmount = Abi.uint256.pipe(Abi.schema, Schema.decodeTo(Usdc), Abi.fromSchema);
 * ```
 *
 * A Schema that is built on no type of `Abi` is no Solidity type: every use of
 * it fails, and says so. The Schema is synchronous and needs no service: one
 * that waits fails with an `AbiError`.
 */
export const fromSchema = <T>(schema: Schema.Codec<T, any, never, never>): Type<T> => {
  const base = typeAt(schema.ast);
  if (base === undefined) return refused(NOT_A_TYPE) as never;
  const encode = Schema.encodeUnknownExit(schema);
  const decode = Schema.decodeUnknownExit(schema);
  const layout = layoutOf(base);
  // a Schema can end at the type side of the Schema of a type, `Schema.toType`: what it encodes
  // to is then no plain value of that type, which the bytes are written from
  const isPlain = Schema.is(Schema.toEncoded(schemaOf(base)));
  return make<T>({
    layout,
    toPlain: (value) => {
      const exit = encode(value);
      if (Exit.isFailure(exit)) return refusalOf(exit.cause);
      return isPlain(exit.value)
        ? (exit.value as Value)
        : new Refusal(`The Schema does not encode to a plain value of ${layout.signature}`);
    },
    fromPlain: (plain) => {
      const exit = decode(plain);
      return Exit.isFailure(exit) ? refusalOf(exit.cause) : exit.value;
    },
    same: false,
    source: { kind: "schema", schema },
  });
};
