import { Context, Effect, Schema, SchemaAST } from "effect";
import { CodecError } from "../errors/CodecError.ts";
import { nodeOf } from "../transport/nodes.ts";
import { Transport } from "../transport/service.ts";
import { placeOf } from "./place.ts";

/** A schema that needs no services to decode or encode. */
export type Codec = Schema.Codec<any, any, never, never>;

/**
 * Encodes the params of `method`, failing with a {@link CodecError}. `said` puts the schema's
 * message in the words of the method.
 */
export const encodeParams = <S extends Codec>(
  method: string,
  schema: S,
  said?: (message: string, params: S["Type"]) => string,
) => {
  const encode = Schema.encodeEffect(schema);
  return (params: S["Type"]): Effect.Effect<S["Encoded"], CodecError> =>
    Effect.mapError(encode(params), (cause) => {
      if (said !== undefined) {
        // `message` is a getter of the class: the issue stays as Schema made it
        Object.defineProperty(cause, "message", { value: said(cause.message, params) });
      }
      return new CodecError({ method, on: "params", value: params, cause });
    });
};

/**
 * Whether what was thrown says that the stack is full. V8 and JavaScriptCore throw a `RangeError`
 * for it, which is thrown for other reasons as well, and SpiderMonkey an `InternalError`.
 */
const isTooDeep = (defect: unknown): boolean =>
  defect instanceof Error && /call stack|too much recursion/i.test(defect.message);

/** What is said of an answer whose values are inside each other more often than can be read. */
export const TOO_DEEP = "It nests deeper than can be read";

/** `cause`, whose message can be written: Schema writes one from the place, which may be as deep. */
const readable = (cause: Error): Error => {
  try {
    // written once, here: the program that reads it may be deeper in the stack
    return Object.defineProperty(cause, "message", { value: cause.message });
  } catch {
    return new Error(TOO_DEEP);
  }
};

/**
 * Decodes what the node sent for `method`, failing with a {@link CodecError}.
 *
 * The failure keeps the answer. One that repeats what the node was asked with, its URL or a header, is
 * written without it, and read again: what Schema says of an answer holds a part of it.
 *
 * A trace is a tree, which a node may make deeper than the stack: that is a {@link CodecError} too.
 */
export const decodeResult = <S extends Codec>(method: string, schema: S) => {
  const decode = Schema.decodeUnknownEffect(schema);
  const read = (answer: unknown): Effect.Effect<S["Type"], Error> =>
    Effect.catchDefect(Effect.mapError(decode(answer), readable), (defect) =>
      isTooDeep(defect) ? Effect.fail(new Error(TOO_DEEP)) : Effect.die(defect),
    );
  const failing = (value: unknown, cause: Error) =>
    Effect.fail(new CodecError({ method, on: "result", value, cause }));
  return (result: unknown): Effect.Effect<S["Type"], CodecError> =>
    Effect.catch(read(result), (cause) =>
      Effect.withFiber(({ context }) => {
        // the answer, without what the transport in context asked with
        const transport = Context.getOrUndefined(context, Transport);
        const said = (transport && nodeOf(transport).clean?.(result, context)) ?? result;
        if (said === result) return failing(result, cause);
        // what is written may end where it was too deep, and be read
        if (cause.message === TOO_DEEP) return failing(said, new Error(TOO_DEEP));
        return Effect.matchEffect(read(said), {
          onFailure: (cause) => failing(said, cause),
          onSuccess: () => failing(said, new Error("It repeats what was asked with")),
        });
      }),
    );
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
