/**
 * Typed `eth_subscribe` definitions.
 *
 * A {@link Subscription} is a kind of subscription with the schemas of its
 * params and of the items the node pushes, and is itself the function that
 * opens it: `Eth.subscribe.newHeads()` is a `Stream` that needs
 * `Subscriptions`, which transports that can push provide.
 */
import { Effect, Schema, Stream } from "effect";
import { type Codec, decodeResult, type Ordered, positional } from "../internal/codec.ts";
import type { Matching, Named, Unnamed } from "../internal/names.ts";
import * as Internal from "../internal/overload.ts";
import type { Overloaded } from "../internal/overload.ts";
import type * as Method from "./Method.ts";
import { hereOf, onceHere } from "../transport/here.ts";
import { Subscriptions } from "../transport/service.ts";

/**
 * A subscription kind.
 *
 * - `kind`: its name, the first param of `eth_subscribe`.
 * - `params`: the schema of the params after it.
 * - `item`: the schema of each item pushed.
 *
 * The stream unsubscribes when it ends or is interrupted, and carries on over
 * a reconnection: the subscription is issued again, and what the node emitted
 * in between is not replayed.
 *
 * `Names` holds the names of its params, where its definition gives them.
 */
export interface Subscription<
  Kind extends string,
  Params extends Codec,
  Item extends Codec,
  Names extends ReadonlyArray<unknown> = Unnamed,
> {
  (...args: Named<Params["Type"], Names>): Stream.Stream<Item["Type"], Method.Error, Subscriptions>;
  readonly kind: Kind;
  readonly params: Params;
  readonly item: Item;
}

/** Any subscription, whatever its schemas. */
export type Any = Subscription<string, any, any, any>;

/**
 * Defines a subscription kind. The type argument names its params, as that of
 * `Method.make` does.
 *
 * ```ts
 * const newHeads = Subscription.make()("newHeads", [], Block.headerSchema)
 * const logs = Subscription.make<[filter: unknown]>()("logs", [Filter.schema], Log.schema)
 * ```
 */
export const make =
  <Names extends ReadonlyArray<unknown> = Unnamed>() =>
  <const Kind extends string, const Params extends ReadonlyArray<Codec>, Item extends Codec>(
    kind: Kind,
    params: Params & Ordered<Params> & Matching<Schema.Tuple<Params>["Type"], Names>,
    item: Item,
  ): Subscription<Kind, Schema.Tuple<Params>, Item, Names> => {
    const { schema, encode } = positional("eth_subscribe", params);
    const decode = decodeResult("eth_subscribe", item);
    const open = (...args: ReadonlyArray<unknown>) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const subscriptions = yield* Subscriptions;
          const params = yield* encode(args);
          return subscriptions.opened([kind, ...params]).pipe(
            onceHere(hereOf(subscriptions)),
            Stream.switchMap(({ items }) => Stream.mapEffect(items, decode)),
          );
        }),
      );
    return Object.assign(open, { kind, params: schema, item }) as Subscription<
      Kind,
      any,
      Item,
      Names
    >;
  };

/**
 * One kind whose items depend on its params, such as pending transactions
 * pushed as hashes or in full. A call goes to the first variant whose params
 * accept the arguments.
 */
export const overload = <const Variants extends readonly [Any, ...Array<Any>]>(
  ...variants: Variants
): Overloaded<Variants, "kind"> => Internal.overload(variants, "kind");
