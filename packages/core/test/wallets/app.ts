import { Cause, Effect, Exit, type Fiber, Layer, Option, Stream, SubscriptionRef } from "effect";
import { Connection, type Eip1193, Wallets } from "../../src/index.ts";

/** The layers of an app, without its node: a connection over the wallets given. */
export const app = (
  options?: Parameters<typeof Connection.layer>[0],
  wallets: Layer.Layer<Wallets.Wallets> = Wallets.of([]),
) => Effect.provide(Connection.layer(options).pipe(Layer.provideMerge(wallets)));

/** A provider as a wallet of the list, under an id of its own. */
export const listed = (id: string, provider: Eip1193.Provider): Wallets.Wallet => ({
  id,
  name: id,
  provider: Effect.succeed(provider),
});

/** A source of wallets that a test fills in, as wallets that announce themselves late do. */
export const announcing = Effect.map(
  SubscriptionRef.make<ReadonlyArray<Wallets.Wallet>>([]),
  (list) => ({
    announce: (wallet: Wallets.Wallet) =>
      SubscriptionRef.update(list, (known) => [...known, wallet]),
    layer: Layer.succeed(Wallets.Wallets)({
      get: SubscriptionRef.get(list),
      changes: SubscriptionRef.changes(list),
    }),
  }),
);

/** Lets what is due now happen: a forked fiber starts, a stream delivers. */
export const turn = Effect.yieldNow.pipe(Effect.repeat({ times: 5 }));

/** Every state `Connection.changes` gives from now on, as they come. */
export const watched = Effect.gen(function* () {
  const states: Array<Connection.State> = [];
  yield* Effect.forkScoped(
    Stream.runForEach(Connection.changes, (state) => Effect.sync(() => states.push(state))),
  );
  yield* turn;
  return states;
});

/** Every value `Connection.waiting` gives from now on, as they come. None is `undefined`. */
export const followed = Effect.gen(function* () {
  const seen: Array<Connection.Waiting | undefined> = [];
  yield* Effect.forkScoped(
    Stream.runForEach(Connection.waiting, (waiting) =>
      Effect.sync(() => seen.push(Option.getOrUndefined(waiting))),
    ),
  );
  yield* Effect.repeat(Effect.yieldNow, { until: () => seen.length > 0 });
  return seen;
});

/** Waits for the state to have this `_tag`: what a wallet's answer brings is not there at once. */
export const until = (tag: Connection.State["_tag"]) =>
  Connection.changes.pipe(
    Stream.filter((state) => state._tag === tag),
    Stream.runHead,
  );

/** Whether a fiber ended because it was interrupted, and for no other reason. */
export const interrupted = (fiber: Fiber.Fiber<unknown, unknown>) => {
  const exit = fiber.pollUnsafe();
  return exit !== undefined && Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause);
};

/** A user who says no to the requests given, and yes to the rest. Every prompt is kept. */
export const user = (...refused: ReadonlyArray<string>) => {
  const prompts: Array<string> = [];
  return {
    prompts,
    approve: ({ method }: { readonly method: string }) =>
      Effect.sync(() => {
        prompts.push(method);
        return !refused.includes(method);
      }),
  };
};

/** The provider events a connection listens to. */
export const EVENTS = ["accountsChanged", "chainChanged", "disconnect"];
