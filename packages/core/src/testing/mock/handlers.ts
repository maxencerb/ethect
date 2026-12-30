/** How a mock answers a method: `MockProvider.handler`, and what one is. */
import { Effect, Result, Schema, SchemaAST } from "effect";
import type * as RpcError from "../../errors/RpcError.ts";
import type * as Method from "../../rpc/Method.ts";

/** The error object a handler fails with, as a wallet would reject with it. */
export type Failure = typeof RpcError.Wire.Type;

/** How the mock answers one method. */
export interface Handler {
  readonly method: string;
  readonly respond: (params: unknown) => Effect.Effect<unknown, unknown>;
  /** Whether these params are for this handler to answer. Left out, any are. */
  readonly accepts?: (params: unknown) => boolean;
}

/** A method, or one made of several variants with `Method.overload`. */
type Mockable =
  | Method.Any
  | { readonly method: string; readonly variants: ReadonlyArray<Method.Any> };

/** Whether the params are one list of any length, which is one argument: see `Method.Args`. */
const isList = ({ params }: Method.Any): boolean => {
  const { ast } = params as Schema.Top;
  return SchemaAST.isArrays(ast) && ast.rest.length > 0;
};

/** The definitions a handler answers for: the method itself, or each of its variants. */
type Variant<M extends Mockable> = M extends { readonly variants: ReadonlyArray<infer V> } ? V : M;

/**
 * Answers `method` with `respond`, which takes the call's arguments decoded
 * and returns its result, both as the method's schemas type them. For a method
 * with variants, `respond` answers them all: it gets the arguments of the
 * variant called and returns that variant's result.
 */
export const handler = <M extends Mockable>(
  method: M,
  respond: (
    ...args: Parameters<Variant<M>>
  ) => Effect.Effect<Variant<M>["result"]["Type"], Failure>,
): Handler => {
  const variants = ("variants" in method ? method.variants : [method as Method.Any]).map(
    (variant) => ({
      decode: Schema.decodeUnknownResult(variant.params as Schema.Codec<unknown, unknown>),
      encode: Schema.encodeEffect(variant.result as Schema.Codec<unknown, unknown>),
      spread: (args: unknown) =>
        (Array.isArray(args) && !isList(variant) ? args : [args]) as Parameters<Variant<M>>,
    }),
  );
  // The variant called is the first whose params read the request's. When
  // none does, the first one's refusal is the answer.
  const read = (params: unknown) => {
    const attempts = variants.map(({ decode, encode, spread }) =>
      Result.map(decode(params), (args) => ({ args: spread(args), encode })),
    );
    return attempts.find(Result.isSuccess) ?? attempts[0]!;
  };
  return {
    method: method.method,
    accepts: (params) => Result.isSuccess(read(params)),
    respond: (params) =>
      Effect.fromResult(read(params)).pipe(
        Effect.mapError((cause): Failure => ({ code: -32602, message: cause.message })),
        Effect.flatMap(({ args, encode }) => Effect.flatMap(respond(...args), encode)),
      ),
  };
};
