import { Deferred, Effect, Fiber, Result, Stream } from "effect";
import { type Eip1193, Transport } from "../../src/index.ts";
import { MockProvider } from "../../src/testing.ts";

/**
 * An EIP-1193 provider backed by a transport, the way a wallet relays calls to
 * its node: it rejects with the node's error object, and relays subscription
 * items as `message` events under ids of its own.
 */
export const make = Effect.gen(function* () {
  const transport = yield* Transport.Transport;
  const subscriptions = yield* Transport.Subscriptions;
  const scope = yield* Effect.scope;
  // only for its events: the calls go to the transport
  const events = MockProvider.make([]);
  const relays = new Map<string, Fiber.Fiber<void, unknown>>();
  let nextId = 0;

  const subscribe = (params: ReadonlyArray<unknown>) =>
    Effect.gen(function* () {
      const subscription = `0xwallet${nextId++}`;
      // A wallet answers once its node has the subscription, and with its node's refusal: what
      // is pushed from the answer on is relayed, on each connection of the wallet to its node.
      const taken = yield* Deferred.make<void, Transport.Error>();
      const relay = yield* subscriptions.opened(params).pipe(
        Stream.tap(() => Deferred.succeed(taken, undefined)),
        Stream.switchMap(({ items }) => items),
        Stream.runForEach((result) =>
          Effect.sync(() =>
            events.emit("message", { type: "eth_subscription", data: { subscription, result } }),
          ),
        ),
        Effect.tapError((error) => Deferred.fail(taken, error)),
        Effect.forkIn(scope),
      );
      relays.set(subscription, relay);
      yield* Deferred.await(taken);
      return subscription;
    });

  const unsubscribe = (subscription: string) =>
    Effect.gen(function* () {
      const relay = relays.get(subscription);
      if (relay === undefined) return false;
      relays.delete(subscription);
      yield* Fiber.interrupt(relay);
      return true;
    });

  const provider: Eip1193.Provider = {
    ...events,
    request: ({ method, params }) => {
      const args = (params ?? []) as ReadonlyArray<unknown>;
      const call =
        method === "eth_subscribe"
          ? subscribe(args)
          : method === "eth_unsubscribe"
            ? unsubscribe(args[0] as string)
            : transport.request(method, args);
      return Effect.runPromise(Effect.result(call as Effect.Effect<unknown, Transport.Error>)).then(
        (result) =>
          Result.isSuccess(result) ? result.success : Promise.reject(toWire(result.failure)),
      );
    },
  };
  return provider;
});

// A wallet rejects with the node's error object, or with whatever went wrong inside it.
const toWire = (error: Transport.Error) =>
  error._tag === "RpcError"
    ? { code: error.code, message: error.message, data: error.data }
    : error;
