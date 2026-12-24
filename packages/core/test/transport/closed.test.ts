import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Transport, TransportError } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { chain } from "../harness/chains.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import * as MockSocket from "../harness/mockSocket.ts";

/** A layer that is built, and what releases it. */
const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const context = yield* Layer.buildWithScope(layer, scope);
    return { provide: Effect.provide(context), release: Scope.close(scope, Exit.void) };
  });

const answering = MockHttp.make((body) =>
  Effect.succeed(MockHttp.json(MockHttp.result(body, "0x1"))),
).layer;

const reasonOf = (error: { readonly _tag: string }) =>
  error._tag === "TransportError"
    ? (error as TransportError.TransportError).reason._tag
    : error._tag;

describe("a transport whose layer was released", () => {
  const mine = chain(1).pipe(Transport.http("https://node.test"));

  it.effect("fails a request with Closed, and says so", () =>
    Effect.gen(function* () {
      const layer = yield* built(Transport.layer(mine).pipe(Layer.provide(answering)));
      assert.strictEqual(yield* Eth.blockNumber().pipe(layer.provide), 1n);
      yield* layer.release;
      const error = yield* Eth.blockNumber().pipe(layer.provide, Effect.flip);
      assert.strictEqual(reasonOf(error), "Closed");
      assert.include(error.message, "is closed: the layer it comes from was released");
    }),
  );

  it.effect("so do the chains of an app, whether one was used or not", () =>
    Effect.gen(function* () {
      const other = chain(10).pipe(Transport.http("https://node.test"));
      const layer = yield* built(Transport.chains([mine, other]).pipe(Layer.provide(answering)));
      yield* Eth.blockNumber().pipe(Transport.on(1), layer.provide);
      yield* layer.release;
      for (const id of [1, 10]) {
        const error = yield* Eth.blockNumber().pipe(Transport.on(id), layer.provide, Effect.flip);
        assert.strictEqual(reasonOf(error), "Closed");
      }
      // a chain that was never given is still one
      const never = yield* Eth.blockNumber().pipe(Transport.on(5), layer.provide, Effect.flip);
      assert.strictEqual(never._tag, "TransportUnknownChain");
    }),
  );

  it.effect("a request that waits to be sent again is told, and is not sent", () =>
    Effect.gen(function* () {
      let asked = 0;
      const down = MockHttp.make(() =>
        Effect.andThen(
          Effect.sync(() => asked++),
          Effect.fail(new TypeError("Failed to fetch")),
        ),
      );
      const layer = yield* built(Transport.bare(mine).pipe(Layer.provide(down.layer)));
      const reading = yield* Eth.blockNumber().pipe(layer.provide, Effect.flip, Effect.forkDetach);
      yield* TestClock.adjust("10 millis");
      const before = asked;
      yield* layer.release;
      yield* TestClock.adjust("1 minute");
      assert.strictEqual(reasonOf(yield* Fiber.join(reading)), "Closed");
      assert.strictEqual(asked, before);
    }),
  );

  it.effect("over a socket, a request that waits for its answer is told, and a subscription", () =>
    Effect.gen(function* () {
      const socket = MockSocket.make((message) =>
        message.method === "eth_chainId"
          ? MockHttp.result(message, "0x1")
          : message.method === "eth_subscribe"
            ? MockHttp.result(message, "0xa")
            : undefined,
      );
      const layer = yield* built(
        Transport.bare(chain(1).pipe(Transport.ipc())).pipe(Layer.provide(socket.layer)),
      );
      const waiting = [
        yield* Effect.asVoid(Eth.blockNumber()).pipe(layer.provide, Effect.flip, Effect.forkDetach),
        yield* Stream.runDrain(Eth.subscribe.newHeads()).pipe(
          layer.provide,
          Effect.flip,
          Effect.forkDetach,
        ),
      ];
      yield* TestClock.adjust("1 second");
      yield* layer.release;
      for (const fiber of waiting) {
        assert.strictEqual(reasonOf(yield* Fiber.join(fiber)), "Closed");
      }
      const later = yield* Eth.blockNumber().pipe(layer.provide, Effect.flip);
      assert.strictEqual(reasonOf(later), "Closed");
    }),
  );
});
