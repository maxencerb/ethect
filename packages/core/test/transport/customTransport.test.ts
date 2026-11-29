import { assert, describe, it } from "@effect/vitest";
import { Context, Deferred, Effect, Fiber, Layer, PubSub, Stream } from "effect";
import { Hash, Transport, TransportError } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";

/**
 * A transport of one's own, made from what the package exports: a way to send
 * calls, and the items its connection pushes. Here the node is a few lines
 * that assign one subscription id and note the calls they get.
 */
const make = Effect.gen(function* () {
  const items = yield* PubSub.unbounded<Transport.PushedItem>();
  const subscribing = yield* Deferred.make<void>();
  const unsubscribed = yield* Deferred.make<Transport.Params>();
  const calls: Array<string> = [];
  const request: Transport.Transport["Service"]["request"] = (method, params) =>
    Effect.suspend((): Effect.Effect<unknown> => {
      calls.push(method);
      if (method === "eth_subscribe")
        return Effect.as(Deferred.succeed(subscribing, undefined), "0xmine");
      return Effect.as(Deferred.succeed(unsubscribed, params), true);
    });
  const layer = Layer.effectContext(
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      return Context.make(Transport.Transport, { request }).pipe(
        Context.add(
          Transport.Subscriptions,
          Transport.subscriptionsOver({ request, items, scope }),
        ),
      );
    }),
  );
  const push = (subscription: string, result: unknown) =>
    PubSub.publish(items, { subscription, result });
  return { calls, layer, push, subscribing, unsubscribed };
});

describe("a transport of one's own", () => {
  it.effect("serves subscriptions with the exported engine: ids, routing and unsubscribing", () =>
    Effect.gen(function* () {
      const node = yield* make;
      // built once and kept, as a transport is: the calls a stream leaves behind need it
      const transport = yield* Layer.build(node.layer);
      const mine = Hash.keccak256Utf8("mine");
      const pending = yield* Eth.subscribe
        .newPendingTransactions()
        .pipe(Stream.take(2), Stream.runCollect, Effect.provide(transport), Effect.forkChild);
      // pushed as soon as the node is asked, and for another subscription in between
      yield* Deferred.await(node.subscribing);
      yield* node.push("0xmine", mine);
      yield* node.push("0xother", Hash.keccak256Utf8("other"));
      yield* node.push("0xmine", mine);
      assert.deepStrictEqual(yield* Fiber.join(pending), [mine, mine]);
      assert.deepStrictEqual(yield* Deferred.await(node.unsubscribed), ["0xmine"]);
      assert.deepStrictEqual(node.calls, ["eth_subscribe", "eth_unsubscribe"]);
    }),
  );

  it.effect("fails a subscription whose one connection is lost before the node answers", () =>
    Effect.gen(function* () {
      const lost = new TransportError.TransportError({
        reason: { _tag: "ConnectionLost" },
        message: "The channel closed",
      });
      const request = () => Effect.fail(lost);
      const scope = yield* Effect.scope;
      const items = yield* PubSub.unbounded<Transport.PushedItem>();
      // no `connections`: nothing will take over, so waiting would be forever
      const subscriptions = Transport.subscriptionsOver({ request, items, scope });
      const error = yield* Eth.subscribe
        .newHeads()
        .pipe(
          Stream.runDrain,
          Effect.provideService(Transport.Subscriptions, subscriptions),
          Effect.flip,
        );
      assert.strictEqual(error, lost);
    }),
  );
});
