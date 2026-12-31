/**
 * Typed JSON-RPC method definitions.
 *
 * A {@link Method} is the wire name of a method with the schemas of its params
 * and result, and is itself the function that calls it: `Eth.getBalance(address,
 * "latest")` is an `Effect` that needs a `Transport`. The definition is written
 * once and works over every transport.
 */
import { Effect, Schema } from "effect";
import type { CodecError } from "../errors/CodecError.ts";
import {
  type Codec,
  decodeResult,
  encodeParams,
  type Ordered,
  positional,
} from "../internal/codec.ts";
import type { Matching, Named, Unnamed } from "../internal/names.ts";
import * as Internal from "../internal/overload.ts";
import type { Definition, Overloads } from "../internal/overload.ts";
import * as Service from "../transport/service.ts";
import { withTries } from "../transport/tries.ts";

/**
 * Several definitions under the name they share: what {@link overload} returns, and
 * `Subscription.overload` with it. It is the function the variants make together, with that
 * name (their `Key`: `"method"`, or `"kind"` for a subscription) and the variants themselves.
 */
export type Overloaded<
  Variants extends readonly [Definition, ...Array<Definition>],
  Key extends keyof Variants[0],
> = Overloads<Variants> & { readonly [K in Key]: Variants[0][K] } & { readonly variants: Variants };

/**
 * The schema of a field, or a trailing param, that may be absent. A key set to `undefined` is
 * an absent key: only a provider in the page can send one, since JSON drops it. Encoding never
 * writes one. The schemas of the wire types name such a field by it, which keeps them short:
 * `Method.optional<Quantity.schema>`.
 */
export interface optional<S extends Schema.Top> extends Schema.decodeTo<
  Schema.optionalKey<S>,
  Schema.optionalKey<Schema.UndefinedOr<Schema.toEncoded<S>>>
> {}

/**
 * The schema of a field some nodes leave out and others send as `null`: both decode to an
 * absent key, as `undefined` does. Its schemas name it as they name {@link optional}:
 * `Method.nullish<Quantity.schema>`.
 */
export interface nullish<S extends Schema.Top> extends Schema.decodeTo<
  Schema.optionalKey<S>,
  Schema.optionalKey<Schema.NullishOr<Schema.toEncoded<S>>>
> {}

/** What calling a method can fail with. */
export type Error = Service.Error | CodecError;

/**
 * The arguments of a call: the positional params spread out, or the one value that all the params
 * are, an object or a list of any length.
 */
export type Args<Params extends Codec> =
  Params["Type"] extends ReadonlyArray<unknown>
    ? // `unknown` for the length of `any`: the arguments of any method
      unknown extends Params["Type"]["length"]
      ? Params["Type"]
      : number extends Params["Type"]["length"]
        ? [params: Params["Type"]]
        : Params["Type"]
    : [params: Params["Type"]];

/**
 * A JSON-RPC method.
 *
 * - `method`: its name on the wire.
 * - `params`: the schema of the request's `params`, a tuple for positional
 *   params or a struct for the few methods that take them by name.
 * - `result`: the schema of the response's `result`.
 *
 * `Names` holds the names of its positional params, where its definition
 * gives them: they are what a call shows for its arguments.
 */
export interface Method<
  Name extends string,
  Params extends Codec,
  Result extends Codec,
  Names extends ReadonlyArray<unknown> = Unnamed,
> {
  (...args: Named<Args<Params>, Names>): Effect.Effect<Result["Type"], Error, Service.Transport>;
  readonly method: Name;
  readonly params: Params;
  readonly result: Result;
}

/** Any method, whatever its schemas. */
export type Any = Method<string, any, any, any>;

const define = <Name extends string, Params extends Codec, Result extends Codec>(
  method: Name,
  params: Params,
  result: Result,
  encode: (args: ReadonlyArray<unknown>) => Effect.Effect<Params["Encoded"], CodecError>,
): Method<Name, Params, Result> => {
  const decode = decodeResult(method, result);
  // The stack a span captures by default would point here, whatever the call: none is taken.
  const spanned = Effect.withSpan(method, { kind: "client" }, { captureStackTrace: false });
  const call = (...args: ReadonlyArray<unknown>) =>
    spanned(
      withTries(
        Service.Transport.use((transport) =>
          encode(args).pipe(
            Effect.flatMap((params) => transport.request(method, params)),
            Effect.flatMap(decode),
          ),
        ),
      ),
    );
  return Object.assign(call, { method, params, result }) as Method<Name, Params, Result>;
};

/**
 * Defines a method with positional params. Optional ones come last.
 *
 * The type argument names the params, in a tuple whose labels are the names
 * and whose types are not read: the schemas give them. An optional param has
 * an optional name. Without names, the method takes the same arguments.
 *
 * ```ts
 * const getBalance = Method.make<[address: unknown, block: unknown]>()(
 *   "eth_getBalance",
 *   [Address.wireSchema, BlockId.schema],
 *   Quantity.schema,
 * )
 * // getBalance(address, block)
 * ```
 */
export const make =
  <Names extends ReadonlyArray<unknown> = Unnamed>() =>
  <const Name extends string, const Params extends ReadonlyArray<Codec>, Result extends Codec>(
    method: Name,
    params: Params & Ordered<Params> & Matching<Schema.Tuple<Params>["Type"], Names>,
    result: Result,
  ): Method<Name, Schema.Tuple<Params>, Result, Names> => {
    const { schema, encode } = positional(method, params);
    return define(method, schema as Codec, result, encode) as Method<Name, any, Result, Names>;
  };

/**
 * Defines a method whose params are one object sent by name, such as
 * `wallet_watchAsset`, or one list of any length, as
 * `wallet_requestExecutionPermissions` takes. The type argument names that
 * value, as it names the params of {@link make}; without it, the argument is
 * `params`.
 */
export const makeByName =
  <Names extends ReadonlyArray<unknown> = Unnamed>() =>
  <const Name extends string, Params extends Codec, Result extends Codec>(
    method: Name,
    params: Params & Matching<[Params["Type"]], Names>,
    result: Result,
  ): Method<Name, Params, Result, Names> => {
    const schema: Params = params;
    const encode = encodeParams(method, schema);
    const call = define(method, schema, result, ([params]) => encode(params));
    return call as Method<Name, Params, Result, Names>;
  };

/**
 * One method whose result depends on its params, such as a block asked for
 * with its transactions as hashes or in full. Each variant is a definition of
 * its own; a call goes to the first one whose params accept the arguments.
 */
export const overload = <const Variants extends readonly [Any, ...Array<Any>]>(
  ...variants: Variants
): Overloaded<Variants, "method"> => Internal.overload(variants, "method");
