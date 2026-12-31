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

/** What a handler answers, when it is known: some forms of its method, or the reads of a function. */
type Scope =
  | { readonly methods: ReadonlyArray<Method.Any> }
  | { readonly selector: string; readonly at: string | undefined };

const scopes = new WeakMap<Handler, Scope>();
/** The handlers of `MockProvider.node`: a test puts its own before them to replace one. */
const replaceable = new WeakSet<Handler>();

/** Notes what a handler answers. */
export const scoped = (handler: Handler, scope: Scope): Handler => {
  scopes.set(handler, scope);
  return handler;
};

/** A handler of the node, with another way to respond. */
export const ofNode = (handler: Handler, respond: Handler["respond"]): Handler => {
  const own = { ...handler, respond };
  const scope = scopes.get(handler);
  if (scope !== undefined) scopes.set(own, scope);
  replaceable.add(own);
  return own;
};

/** Whether a handler takes every call that another of its method would. */
const covers = (first: Handler, later: Handler): boolean => {
  const [mine, theirs] = [scopes.get(first), scopes.get(later)];
  if (mine === undefined) return first.accepts === undefined;
  if (theirs === undefined) return false;
  if ("methods" in mine) {
    return "methods" in theirs
      ? theirs.methods.every((method) => mine.methods.includes(method))
      : true; // a handler of `eth_call` takes the reads of every function
  }
  return (
    "selector" in theirs &&
    mine.selector === theirs.selector &&
    (mine.at === undefined || mine.at === theirs.at)
  );
};

/** Why a handler of a list is never asked, for the first that is not. */
export const neverAsked = (handlers: ReadonlyArray<Handler>): string | undefined => {
  const dead = handlers.find(
    (later, index) =>
      !replaceable.has(later) &&
      handlers
        .slice(0, index)
        .some((first) => first.method === later.method && covers(first, later)),
  );
  if (dead === undefined) return undefined;
  const scope = scopes.get(dead);
  const read =
    scope !== undefined && "selector" in scope
      ? ` (${scope.selector} at ${scope.at ?? "any address"})`
      : "";
  return `The handler of ${dead.method}${read} is never asked: one before it answers every call that it would. Put it first, before MockProvider.node() too`;
};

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
  const methods = "variants" in method ? method.variants : [method as Method.Any];
  const variants = methods.map((variant) => ({
    decode: Schema.decodeUnknownResult(variant.params as Schema.Codec<unknown, unknown>),
    encode: Schema.encodeEffect(variant.result as Schema.Codec<unknown, unknown>),
    spread: (args: unknown) =>
      (Array.isArray(args) && !isList(variant) ? args : [args]) as Parameters<Variant<M>>,
  }));
  // The variant called is the first whose params read the request's. When
  // none does, the first one's refusal is the answer.
  const read = (params: unknown) => {
    const attempts = variants.map(({ decode, encode, spread }) =>
      Result.map(decode(params), (args) => ({ args: spread(args), encode })),
    );
    return attempts.find(Result.isSuccess) ?? attempts[0]!;
  };
  const made: Handler = {
    method: method.method,
    accepts: (params) => Result.isSuccess(read(params)),
    respond: (params) =>
      Effect.fromResult(read(params)).pipe(
        Effect.mapError((cause): Failure => ({ code: -32602, message: cause.message })),
        Effect.flatMap(({ args, encode }) => Effect.flatMap(respond(...args), encode)),
      ),
  };
  return scoped(made, { methods });
};
