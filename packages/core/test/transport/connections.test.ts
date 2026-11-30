import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, PubSub, Schedule, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Transport } from "../../src/index.ts";
import { MockProvider } from "../../src/testing.ts";
import * as MockSocket from "../harness/mockSocket.ts";

/** Lets the other fibers run until `condition` holds. Everything here is in memory. */
const until = (condition: () => boolean) =>
  Effect.repeat(Effect.yieldNow, { until: () => condition() });

/** Notes each connection of the transport in context, in a fiber of its own. */
const connections = Effect.gen(function* () {
  const { connections } = yield* Transport.Subscriptions;
  const seen: Array<number> = [];
  const fiber = yield* connections.pipe(
    Stream.runForEach((connection) => Effect.sync(() => seen.push(connection))),
    Effect.forkChild,
  );
  return { seen, fiber };
});

const over = (socket: MockSocket.MockSocket, options?: Transport.SocketOptions) =>
  Effect.provide(Transport.ipc(options).pipe(Layer.provide(socket.layer)));

describe("the connections of a transport that pushes", () => {
  it.effect("are told as they are established: the open one at once, then each new one", () =>
    Effect.gen(function* () {
      const socket = MockSocket.make();
      yield* Effect.gen(function* () {
        const { seen } = yield* connections;
        yield* until(() => seen.length === 1);
        // a connection that lasted is replaced at once
        yield* TestClock.adjust("5 seconds");
        socket.drop();
        yield* until(() => seen.length === 2);
        socket.drop();
        yield* TestClock.adjust("500 millis");
        yield* until(() => seen.length === 3);
        assert.deepStrictEqual(seen, [1, 2, 3]);
        assert.strictEqual(socket.connections(), 3);
        // one who asks later is told the one that is open
        const late = yield* connections;
        yield* until(() => late.seen.length === 1);
        assert.deepStrictEqual(late.seen, [3]);
      }).pipe(over(socket));
    }),
  );

  it.effect("wait for the first one while the node is away", () =>
    Effect.gen(function* () {
      const socket = MockSocket.make();
      socket.reachable = false;
      yield* Effect.gen(function* () {
        const { seen } = yield* connections;
        yield* TestClock.adjust("500 millis");
        assert.deepStrictEqual(seen, []);
        socket.reachable = true;
        yield* TestClock.adjust("1 second");
        yield* until(() => seen.length === 1);
        assert.deepStrictEqual(seen, [1]);
      }).pipe(over(socket, { reconnect: Schedule.spaced("1 second") }));
    }),
  );

  it.effect("fail when the transport gives up, with why", () =>
    Effect.gen(function* () {
      const socket = MockSocket.make();
      socket.reachable = false;
      yield* Effect.gen(function* () {
        const { fiber } = yield* connections;
        const error = yield* Effect.flip(Fiber.join(fiber));
        assert.isTrue(error._tag === "TransportError" && error.reason._tag === "Unreachable");
      }).pipe(over(socket, { reconnect: Schedule.recurs(0) }));
    }),
  );

  it.effect("are one, told once, for a transport with a single connection", () =>
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const items = yield* PubSub.unbounded<Transport.PushedItem>();
      const own = Transport.subscriptionsOver({
        request: () => Effect.succeed("0x1"),
        items,
        scope,
      });
      assert.deepStrictEqual(yield* Stream.runCollect(own.connections), [0]);

      const { connections } = yield* Transport.Subscriptions.pipe(
        Effect.provide(Transport.eip1193(MockProvider.make([]))),
      );
      assert.deepStrictEqual(yield* Stream.runCollect(connections), [0]);
    }),
  );
});
