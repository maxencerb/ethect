import { Effect, Schema } from "effect";
import { CodecError } from "../errors/CodecError.ts";
import * as Hex from "../primitives/Hex.ts";
import * as Decoder from "./decoder.ts";

/** A schema that needs no services to decode or encode. */
export type Codec = Schema.Codec<any, any, never, never>;

/** Encodes the params of `method`, failing with a {@link CodecError}. */
export const encodeParams = <S extends Codec>(method: string, schema: S) => {
  const encode = Schema.encodeEffect(schema);
  return (params: S["Type"]): Effect.Effect<S["Encoded"], CodecError> =>
    Effect.mapError(
      encode(params),
      (cause) => new CodecError({ method, on: "params", value: params, cause }),
    );
};

/**
 * Decodes what the node sent for `method`, failing with a {@link CodecError}.
 *
 * The decoder read off the schema takes what it can, and is built on the first
 * answer: a program that never calls `method` builds none. What it does not
 * take is decoded by Schema, which says what is wrong with it.
 *
 * The hex of the answer is checked as `Hex.Check` says where the answer is
 * decoded: there is a decoder for each way, built on the first answer checked
 * that way. Schema reads every digit, so an answer it decodes alone is
 * checked in full whatever the reference says.
 */
export const decodeResult = <S extends Codec>(method: string, schema: S) => {
  const decode = Schema.decodeUnknownEffect(schema);
  const compiled: { [Check in Hex.Check]?: Decoder.Decoder | undefined } = {};
  return (result: unknown): Effect.Effect<S["Type"], CodecError> =>
    Effect.withFiber((fiber) => {
      const check = fiber.getRef(Hex.Check);
      if (!(check in compiled)) compiled[check] = Decoder.compile(schema.ast, check);
      const decoder = compiled[check];
      const value = decoder === undefined ? Decoder.invalid : decoder(result);
      if (value !== Decoder.invalid) return Effect.succeed(value);
      return Effect.mapError(
        decode(result),
        (cause) => new CodecError({ method, on: "result", value: result, cause }),
      );
    });
};

/**
 * `unknown` for params in an order the wire allows, and otherwise a message
 * no value satisfies: a required param cannot follow an optional one.
 */
export type Ordered<
  Params extends ReadonlyArray<Codec>,
  Optional = false,
> = Params extends readonly [infer Head extends Codec, ...infer Tail extends ReadonlyArray<Codec>]
  ? Head["~type.optionality"] extends "optional"
    ? Ordered<Tail, true>
    : Optional extends true
      ? "A required param cannot follow an optional one"
      : Ordered<Tail>
  : unknown;

// `Schema.Tuple` throws on params that are out of order. The types refuse
// them; where they get past the types, every call is refused instead.
const tuple = <Params extends ReadonlyArray<Codec>>(params: Params): Schema.Tuple<Params> => {
  try {
    return Schema.Tuple(params);
  } catch {
    const unordered = Schema.Never.annotate({
      expected: "no required param after an optional one",
    });
    return unordered as never;
  }
};

/**
 * Drops the arguments a caller left `undefined` at the end, so an omitted
 * optional param is absent from the request rather than sent as `null`.
 */
export const trimEnd = (args: ReadonlyArray<unknown>): ReadonlyArray<unknown> => {
  let length = args.length;
  while (length > 0 && args[length - 1] === undefined) length--;
  return length === args.length ? args : args.slice(0, length);
};

/** Positional params: their schema as a tuple, and the encoding of a call's arguments. */
export const positional = <Params extends ReadonlyArray<Codec>>(method: string, params: Params) => {
  const schema = tuple(params);
  const encode = encodeParams(method, schema as Codec);
  return {
    schema,
    encode: (args: ReadonlyArray<unknown>): Effect.Effect<ReadonlyArray<unknown>, CodecError> =>
      encode(trimEnd(args)),
  };
};
