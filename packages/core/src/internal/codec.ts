import { Context, Effect, Schema, SchemaAST } from "effect";
import { CodecError } from "../errors/CodecError.ts";
import * as Hex from "../primitives/Hex.ts";
import { nodeOf } from "../transport/nodes.ts";
import { Transport } from "../transport/service.ts";
import * as Decoder from "./decoder.ts";
import { placeOf } from "./place.ts";

/** A schema that needs no services to decode or encode. */
export type Codec = Schema.Codec<any, any, never, never>;

/**
 * Encodes the params of `method`, failing with a {@link CodecError}. `said` puts the schema's
 * message in the words of the method.
 *
 * To encode is to decode with the schema turned around: a decoder does it, built on the first call
 * and checking every digit. What it does not take is encoded by Schema, which says what is wrong.
 */
export const encodeParams = <S extends Codec>(
  method: string,
  schema: S,
  said?: (message: string, params: S["Type"]) => string,
) => {
  const encode = Schema.encodeEffect(schema);
  let write: Decoder.Decoder | undefined;
  return (params: S["Type"]): Effect.Effect<S["Encoded"], CodecError> => {
    write ??= Decoder.read(SchemaAST.flip(schema.ast), "strict");
    const value = write(params);
    if (value !== Decoder.invalid) return Effect.succeed(value);
    return Effect.mapError(encode(params), (cause) => {
      if (said !== undefined) {
        // `message` is a getter of the class: the issue stays as Schema made it
        Object.defineProperty(cause, "message", { value: said(cause.message, params) });
      }
      return new CodecError({ method, on: "params", value: params, cause });
    });
  };
};

/**
 * Whether what was thrown says that the stack is full. V8 and JavaScriptCore throw a `RangeError`
 * for it, which is thrown for other reasons as well, and SpiderMonkey an `InternalError`.
 */
const isTooDeep = (defect: unknown): boolean =>
  defect instanceof Error && /call stack|too much recursion/i.test(defect.message);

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
 *
 * The failure keeps the answer. One that repeats what the node was asked with, its URL or a header, is
 * written without it, and read again: what Schema says of an answer holds a part of it.
 *
 * A trace is a tree, which a node may make deeper than the stack: that is a {@link CodecError} too.
 */
export const decodeResult = <S extends Codec>(method: string, schema: S) => {
  const decode = Schema.decodeUnknownEffect(schema);
  const readers: { [Check in Hex.Check]?: Decoder.Decoder } = {};
  const failing = (value: unknown) => (cause: Error) =>
    new CodecError({ method, on: "result", value, cause });
  /** The answer, without what the transport in context asked with. */
  const cleaned = (result: unknown, context: Context.Context<never>) => {
    const transport = Context.getOrUndefined(context, Transport);
    return (transport && nodeOf(transport).clean?.(result)) ?? result;
  };
  return (result: unknown): Effect.Effect<S["Type"], CodecError> =>
    Effect.withFiber((fiber) => {
      const check = fiber.getRef(Hex.Check);
      const tooDeep = (defect: unknown) =>
        isTooDeep(defect)
          ? Effect.fail(
              failing(cleaned(result, fiber.context))(
                new Error("It nests deeper than can be read"),
              ),
            )
          : Effect.die(defect);
      let value: S["Type"];
      try {
        value = (readers[check] ??= Decoder.read(schema.ast, check))(result);
      } catch (defect) {
        return tooDeep(defect);
      }
      if (value !== Decoder.invalid) return Effect.succeed(value);
      return decode(result).pipe(
        Effect.catch((cause) => {
          const said = cleaned(result, fiber.context);
          if (said === result) return Effect.fail(failing(result)(cause));
          return Effect.matchEffect(decode(said), {
            onFailure: (cause) => Effect.fail(failing(said)(cause)),
            onSuccess: () =>
              Effect.fail(failing(said)(new Error("It repeats what was asked with"))),
          });
        }),
        Effect.catchDefect(tooDeep),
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
  return args.slice(0, length);
};

/** `it takes 2 parameters`, or `it takes 1 or 2 parameters` when some may be left out. */
const taken = (params: ReadonlyArray<Codec>): string => {
  const most = params.length;
  const least = params.filter((param) => !SchemaAST.isOptional(param.ast)).length;
  if (most === 0) return "it takes no parameters";
  const between = most - least === 1 ? "or" : "to";
  const count = least === most ? `${most}` : `${least} ${between} ${most}`;
  return `it takes ${count} parameter${most === 1 ? "" : "s"}`;
};

/**
 * What Schema says of a tuple of params, in words: it writes the place of one as `[1]`, which
 * counts from 0 and reads as a value.
 */
const inWords =
  (params: ReadonlyArray<Codec>) =>
  (message: string, args: ReadonlyArray<unknown>): string => {
    if (args.length > params.length) return `${taken(params)}, not ${args.length}`;
    return message.replace(
      /^(.*)\n {2}at \[(\d+)\](.*)$/gm,
      (_, reason: string, at: string, path: string) => {
        const place = placeOf(Number(at));
        if (reason === "Missing key" && path === "") {
          return `${taken(params)}, ${params.length === 1 ? "which" : place} is missing`;
        }
        // one param: only what is inside it has a place
        if (params.length === 1) return path === "" ? reason : `${reason}\n  at ${path}`;
        return `${reason}\n  at ${path === "" ? "" : `${path} in `}${place} of ${params.length} parameters`;
      },
    );
  };

/** Positional params: their schema as a tuple, and the encoding of a call's arguments. */
export const positional = <Params extends ReadonlyArray<Codec>>(method: string, params: Params) => {
  const schema = tuple(params);
  const encode = encodeParams(method, schema as Codec, inWords(params));
  return {
    schema,
    encode: (args: ReadonlyArray<unknown>): Effect.Effect<ReadonlyArray<unknown>, CodecError> =>
      encode(trimEnd(args)),
  };
};
