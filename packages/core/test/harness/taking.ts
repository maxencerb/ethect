import { Effect, PubSub, Stream } from "effect";
import { Transport } from "../../src/index.ts";

type Kind = "newHeads" | "logs";

/**
 * A node over a connection that stays open. It takes each subscription, and pushes under it what the
 * test says: when that is nothing, it is as some public nodes are, which take it and stay silent.
 */
export const taking = (node: Transport.Transport["Service"]) =>
  Effect.gen(function* () {
    const items = yield* PubSub.unbounded<Transport.PushedItem>();
    const scope = yield* Effect.scope;
    const taken: Array<string> = [];
    const left: Array<string> = [];
    const subscriptions = Transport.subscriptionsOver({
      request: (method, params) =>
        Effect.sync(() => {
          const [what] = params as readonly [string];
          if (method === "eth_unsubscribe") return left.push(what) > 0;
          taken.push(what);
          return what;
        }),
      items,
      scope,
      connections: Stream.concat(Stream.make(0), Stream.never),
    });
    return {
      /** The subscriptions it took, and those that were left, by what they are to. */
      taken,
      left,
      push: (subscription: Kind, results: ReadonlyArray<unknown>) => {
        for (const result of results) PubSub.publishUnsafe(items, { subscription, result });
      },
      run: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(
          Effect.provideService(Transport.Transport, node),
          Effect.provideService(Transport.Subscriptions, subscriptions),
        ),
    };
  });

/** What takes each subscription of a program, and pushes nothing: provide it beside any transport. */
export const silent = Effect.provideService(Transport.Subscriptions, {
  opened: () => Stream.concat(Stream.succeed({ id: "0x1", items: Stream.never }), Stream.never),
});
