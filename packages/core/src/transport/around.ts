/**
 * What `Transport.wrap` and `Transport.wrapSubscriptions` share. Each is made as a merged
 * transport is, of one transport: the one the chain was given, or the one of its public URL.
 * A wrap asks nothing by itself: whoever holds it, the layer of the chain or a merged
 * transport, checks the chain of the node through it.
 *
 * ```text
 * built     the transport it is around, then `init`, once: in the scope of the layer
 * `init`    is told where the wrap is, and makes the model its function is given each time
 * ```
 */
import { Context, Effect, type Scope } from "effect";
import type * as Chain from "../chain/Chain.ts";
import { publicly } from "./chains.ts";
import { type Connected, isConnected, nodeOf } from "./connector.ts";
import { checking, hereOf } from "./here.ts";
import { type Assembled, assembled } from "./merged.ts";
import type { Subscriptions, Transport } from "./service.ts";
import type { Self } from "./Transport.ts";

/** Where a wrap is: what its `init` is told, and its function with the model. */
export interface Place {
  readonly chain: Chain.Any;
  readonly transport: string;
}

/**
 * The transport of `chain` with something around it. `assemble` runs once, when the layer of
 * that transport is built, with the transport, with its `Subscriptions` when it can push, and
 * with where it is.
 */
export const around = <R>(
  chain: Chain.Chain | Connected<any, any>,
  assemble: (
    inner: Transport["Service"],
    pusher: Subscriptions["Service"] | undefined,
    where: Place,
  ) => Effect.Effect<Assembled, never, R>,
): Connected<any, any> => {
  const wrapped: Connected<any, any> = isConnected(chain) ? chain : publicly(chain);
  // It is the same transport to whoever names it: a member of a fallback, another wrap.
  const node = nodeOf(wrapped);
  const transport = node.name;
  return assembled(chain, [wrapped], node, ([inner], [pusher]) =>
    Effect.map(assemble(inner!, pusher, { chain, transport }), (made) => {
      const pushed = hereOf(inner!) && pusher && hereOf(pusher);
      return {
        ...made,
        here: hereOf(inner!),
        // a wallet says so for what it pushes: see `provider.ts`
        subscriptions:
          made.subscriptions && pushed ? checking(made.subscriptions, pushed) : made.subscriptions,
      };
    }),
  );
};

/**
 * The model of a wrap, made by its `init`, with what its function is given each time and what
 * it runs in. What the function needs is taken here, where the transport is built: whoever
 * sends a request keeps what is theirs, their span, their logger and their clock.
 */
export const started = <Model, R, RInit>(
  init: ((where: Place) => Effect.Effect<Model, never, RInit | Scope.Scope>) | undefined,
  where: Place,
): Effect.Effect<
  {
    readonly self: Self<Model>;
    readonly within: (outside: Context.Context<never>) => Context.Context<R>;
  },
  never,
  R | RInit | Scope.Scope
> =>
  Effect.gen(function* () {
    const model = init === undefined ? (undefined as Model) : yield* init(where);
    const needs = yield* Effect.context<R>();
    return {
      self: { ...where, model },
      within: (outside: Context.Context<never>) => Context.merge(needs, outside),
    };
  });
