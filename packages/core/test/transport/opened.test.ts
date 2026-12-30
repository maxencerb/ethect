import { assert, describe, it } from "@effect/vitest";
import {
  Deferred,
  Effect,
  Fiber,
  Latch,
  Layer,
  Logger,
  Option,
  PubSub,
  Schedule,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { Transport } from "../../src/index.ts";
import { pushed } from "../harness/pushed.ts";
import * as MockSocket from "../harness/mockSocket.ts";
import { alone } from "../harness/transports.ts";

/** Lets the other fibers run until `condition` holds. Everything here is in memory. */
const until = (condition: () => boolean) =>
  Effect.repeat(Effect.yieldNow, { until: () => condition() });

/** Lets the other fibers run for a while: long enough for anything that is not waiting to be done. */
const settled = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, {
  discard: true,
});

/**
 * A node behind a socket that answers `eth_subscribe` when a test says so, with an id per
 * subscription, and pushes under the id of the moment.
 */
const node = (options: { readonly refuses?: boolean } = {}) => {
  const waiting: Array<{ readonly id: unknown }> = [];
  let subscriptions = 0;
  const socket = MockSocket.make((message) => {
    if (message.method === "eth_subscribe") return void waiting.push(message);
    return { jsonrpc: "2.0", id: message.id, result: true };
  });
  return {
    socket,
    sent: (method: string) => socket.sent.filter((message) => message.method === method),
    /** Answers the `eth_subscribe` that waits: with an id, or with a refusal. */
    answer: () => {
      const { id } = waiting.shift()!;
      socket.push(
        options.refuses === true
          ? { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } }
          : { jsonrpc: "2.0", id, result: `0xsub${++subscriptions}` },
      );
    },
    push: (result: unknown, subscription = `0xsub${subscriptions}`) =>
      socket.push({
        jsonrpc: "2.0",
        method: "eth_subscription",
        params: { subscription, result },
      }),
  };
};

const over = (socket: MockSocket.MockSocket, options?: Transport.SocketOptions) =>
  Effect.provide(alone(Transport.ipc(options)).pipe(Layer.provide(socket.layer)));

/**
 * Notes each time the node takes a subscription to `newHeads`, with what it then pushes: the
 * items of one are read until the next one comes.
 */
const noting = Effect.gen(function* () {
  const { opened } = yield* Transport.Subscriptions;
  const ids: Array<string> = [];
  const items: Array<unknown> = [];
  const fiber = yield* opened(["newHeads"]).pipe(
    Stream.switchMap((subscription) => {
      ids.push(subscription.id);
      return subscription.items;
    }),
    Stream.runForEach((item) => Effect.sync(() => items.push(item))),
    Effect.forkChild,
  );
  return { ids, items, fiber };
});

describe("the subscriptions a node took", () => {
  it.effect("are said when the node answers eth_subscribe, with its id, and not before", () =>
    Effect.gen(function* () {
      const { socket, sent, answer, push } = node();
      yield* Effect.gen(function* () {
        const { ids, items } = yield* noting;
        yield* until(() => sent("eth_subscribe").length === 1);
        assert.deepStrictEqual(sent("eth_subscribe")[0].params, ["newHeads"]);
        // the request left, and the node has not answered: nothing is said
        yield* settled;
        assert.deepStrictEqual(ids, []);
        answer();
        yield* until(() => ids.length === 1);
        assert.deepStrictEqual(ids, ["0xsub1"]);
        // from then on, what the node pushes under that id, and nothing else
        push("a");
        push("b", "0xother");
        push("c");
        yield* until(() => items.length === 2);
        assert.deepStrictEqual(items, ["a", "c"]);
        assert.strictEqual(socket.connections(), 1);
      }).pipe(over(socket));
    }),
  );

  it.effect(
    "are said again on each connection that replaces one, when the node answers there",
    () =>
      Effect.gen(function* () {
        const { socket, sent, answer, push } = node();
        yield* Effect.gen(function* () {
          const { ids, items } = yield* noting;
          yield* until(() => sent("eth_subscribe").length === 1);
          answer();
          yield* until(() => ids.length === 1);
          push("a");
          yield* until(() => items.length === 1);

          // a connection that lasted is replaced at once
          yield* TestClock.adjust("5 seconds");
          socket.drop();
          yield* until(() => sent("eth_subscribe").length === 2);
          // there is a connection, and no subscription on it yet
          yield* settled;
          assert.deepStrictEqual(ids, ["0xsub1"]);
          answer();
          yield* until(() => ids.length === 2);
          assert.deepStrictEqual(ids, ["0xsub1", "0xsub2"]);
          // the id of the connection that went means nothing on the new one
          push("old", "0xsub1");
          push("b");
          yield* until(() => items.length === 2);
          assert.deepStrictEqual(items, ["a", "b"]);
        }).pipe(over(socket));
      }),
  );

  it.effect("miss nothing pushed behind the answer, however late their items are read", () =>
    Effect.gen(function* () {
      const { socket, sent, answer, push } = node();
      yield* Effect.gen(function* () {
        const { opened } = yield* Transport.Subscriptions;
        const read = yield* Deferred.make<string>();
        // what a watcher does: once the node has the subscription, a read, then what is pushed
        const seen = yield* opened(["newHeads"]).pipe(
          Stream.switchMap(({ items }) =>
            Stream.concat(Stream.fromEffect(Deferred.await(read)), items),
          ),
          Stream.take(3),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* until(() => sent("eth_subscribe").length === 1);
        // the answer and two items, while the read is still under way
        answer();
        push("a");
        push("b");
        yield* settled;
        yield* Deferred.succeed(read, "read");
        assert.deepStrictEqual(yield* Fiber.join(seen), ["read", "a", "b"]);
      }).pipe(over(socket));
    }),
  );

  it.effect("end the items of one with it: they are read while the subscription is held", () =>
    Effect.gen(function* () {
      const { socket, sent, answer, push } = node();
      yield* Effect.gen(function* () {
        const { opened } = yield* Transport.Subscriptions;
        // the stream of subscriptions is left after the first one: the node is unsubscribed
        const first = yield* opened(["newHeads"]).pipe(Stream.runHead, Effect.forkChild);
        yield* until(() => sent("eth_subscribe").length === 1);
        answer();
        const { items } = Option.getOrThrow(yield* Fiber.join(first));
        yield* until(() => sent("eth_unsubscribe").length === 1);
        push("late");
        assert.deepStrictEqual(yield* Stream.runCollect(items), []);
      }).pipe(over(socket));
    }),
  );

  it.effect(
    "wait for a connection, and for the next one when one goes before the node answers",
    () =>
      Effect.gen(function* () {
        const { socket, sent, answer } = node();
        socket.reachable = false;
        yield* Effect.gen(function* () {
          const { ids } = yield* noting;
          yield* TestClock.adjust("500 millis");
          assert.deepStrictEqual(socket.sent, []);
          socket.reachable = true;
          yield* TestClock.adjust("1 second");
          yield* until(() => sent("eth_subscribe").length === 1);
          // the connection goes with the request unanswered: the next one asks again
          socket.drop();
          yield* TestClock.adjust("1 second");
          yield* until(() => sent("eth_subscribe").length === 2);
          // the node never answers the request of the connection that went
          answer();
          yield* settled;
          assert.deepStrictEqual(ids, []);
          answer();
          yield* until(() => ids.length === 1);
          assert.deepStrictEqual(ids, ["0xsub2"]);
        }).pipe(over(socket, { reconnect: Schedule.spaced("1 second") }));
      }),
  );

  it.effect(
    "fail as eth_subscribe does when the node refuses, and as the transport when it gives up",
    () =>
      Effect.gen(function* () {
        const refusing = node({ refuses: true });
        yield* Effect.gen(function* () {
          const { fiber } = yield* noting;
          yield* until(() => refusing.sent("eth_subscribe").length === 1);
          refusing.answer();
          const error = yield* Effect.flip(Fiber.join(fiber));
          assert.isTrue(error._tag === "RpcError" && error.reason._tag === "MethodNotFound");
        }).pipe(over(refusing.socket));

        const away = node();
        away.socket.reachable = false;
        yield* Effect.gen(function* () {
          const { fiber } = yield* noting;
          const error = yield* Effect.flip(Fiber.join(fiber));
          assert.isTrue(error._tag === "TransportError" && error.reason._tag === "Unreachable");
        }).pipe(over(away.socket, { reconnect: Schedule.recurs(0) }));
      }),
  );

  it.effect("are cancelled when nobody listens any more", () =>
    Effect.gen(function* () {
      const { socket, sent, answer } = node();
      yield* Effect.gen(function* () {
        const { ids, fiber } = yield* noting;
        yield* until(() => sent("eth_subscribe").length === 1);
        answer();
        yield* until(() => ids.length === 1);
        yield* Fiber.interrupt(fiber);
        yield* until(() => sent("eth_unsubscribe").length === 1);
        assert.deepStrictEqual(sent("eth_unsubscribe")[0].params, ["0xsub1"]);
      }).pipe(over(socket));
    }),
  );

  it.effect("are one, said once, over a transport with a single connection", () =>
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const pushed = yield* PubSub.unbounded<Transport.PushedItem>();
      const calls: Array<string> = [];
      const own = Transport.subscriptionsOver({
        request: (method) => Effect.sync(() => (calls.push(method), "0xmine")),
        items: pushed,
        scope,
      });
      const ids: Array<string> = [];
      const items = yield* own.opened(["newHeads"]).pipe(
        Stream.switchMap((subscription) => {
          ids.push(subscription.id);
          return subscription.items;
        }),
        Stream.take(2),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* until(() => ids.length === 1);
      yield* PubSub.publish(pushed, { subscription: "0xmine", result: 1 });
      yield* PubSub.publish(pushed, { subscription: "0xmine", result: 2 });
      assert.deepStrictEqual(yield* Fiber.join(items), [1, 2]);
      assert.deepStrictEqual(ids, ["0xmine"]);
      yield* until(() => calls.length === 2);
      assert.deepStrictEqual(calls, ["eth_subscribe", "eth_unsubscribe"]);
    }),
  );

  it.effect("are read one after the other, over the connections", () =>
    Effect.gen(function* () {
      const { socket, sent, answer, push } = node();
      yield* Effect.gen(function* () {
        let read = 0;
        const items = yield* pushed(["newHeads"]).pipe(
          Stream.tap(() => Effect.sync(() => read++)),
          Stream.take(2),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* until(() => sent("eth_subscribe").length === 1);
        answer();
        push("a");
        yield* until(() => read === 1);
        yield* TestClock.adjust("5 seconds");
        socket.drop();
        yield* until(() => sent("eth_subscribe").length === 2);
        answer();
        push("b");
        assert.deepStrictEqual(yield* Fiber.join(items), ["a", "b"]);
      }).pipe(over(socket));
    }),
  );

  /** A reader that is busy with its first item until it is told to go on. */
  const slowly = Effect.gen(function* () {
    const { opened } = yield* Transport.Subscriptions;
    const ids: Array<string> = [];
    const items: Array<unknown> = [];
    const goesOn = Latch.makeUnsafe(false);
    yield* opened(["newHeads"]).pipe(
      Stream.switchMap((subscription) => {
        ids.push(subscription.id);
        // the next one interrupts this: what is in hand has to be done with by then
        return Stream.mapEffect(subscription.items, (item) =>
          goesOn.whenOpen(Effect.sync(() => items.push(item))),
        );
      }),
      Stream.runDrain,
      Effect.forkChild,
    );
    return { ids, items, goesOn };
  });

  it.effect("are taken again for a reader behind which 10,000 items wait", () =>
    Effect.gen(function* () {
      const { socket, sent, answer, push } = node();
      const logged: Array<unknown> = [];
      yield* Effect.gen(function* () {
        const reader = yield* slowly;
        yield* until(() => sent("eth_subscribe").length === 1);
        answer();
        yield* until(() => reader.ids.length === 1);
        for (let block = 0; block < 25_000; block++) push(block);
        // answered after what was pushed before it
        yield* (yield* Transport.Transport).request("eth_gasPrice", []);
        // nobody read yet: the node is asked for nothing more
        assert.lengthOf(sent("eth_subscribe"), 1);
        assert.deepStrictEqual(logged, []);

        reader.goesOn.openUnsafe();
        yield* until(() => sent("eth_subscribe").length === 2);
        yield* until(() => sent("eth_unsubscribe").length === 1);
        assert.deepStrictEqual(sent("eth_unsubscribe")[0].params, ["0xsub1"]);
        assert.deepStrictEqual(logged, [
          [
            "The reader of a subscription to newHeads was too far behind: 10000 items wait for it at most, and no more characters than one message may have. What came after them is missed, and the subscription is taken again",
          ],
        ]);

        // it is told, as after a lost connection: it reads what it missed
        answer();
        yield* until(() => reader.ids.length === 2);
        push("next");
        yield* until(() => reader.items.at(-1) === "next");
        // what waited was read, in order, and what the reader had in hand before it. What came
        // after was not kept
        const before = reader.items.slice(0, -1);
        assert.isTrue(before.every((item, index) => item === index));
        assert.isAtLeast(before.length, 10_000);
        assert.isAtMost(before.length, 20_000);
        assert.strictEqual(socket.connections(), 1);
      }).pipe(
        over(socket),
        Effect.provide(Logger.layer([Logger.make(({ message }) => void logged.push(message))])),
      );
    }),
  );

  it.effect("are taken again for a reader behind which more waits than one message may have", () =>
    Effect.gen(function* () {
      const { socket, sent, answer, push } = node();
      yield* Effect.gen(function* () {
        const reader = yield* slowly;
        yield* until(() => sent("eth_subscribe").length === 1);
        answer();
        yield* until(() => reader.ids.length === 1);
        const long = "0".repeat(10_000);
        for (let block = 0; block < 100; block++) push(long);
        yield* (yield* Transport.Transport).request("eth_gasPrice", []);
        reader.goesOn.openUnsafe();
        yield* until(() => sent("eth_subscribe").length === 2);
        answer();
        yield* until(() => reader.ids.length === 2);
        assert.isAtMost(reader.items.length, 20);

        // what was read counts no more
        for (let block = 0; block < 100; block++) {
          push(block + long);
          yield* until(() => reader.items.at(-1) === block + long);
        }
        assert.lengthOf(sent("eth_subscribe"), 2);
      }).pipe(over(socket, { maxAnswerBytes: 100_000 }));
    }),
  );

  it.effect("of a reader that is slow take nothing from another one", () =>
    Effect.gen(function* () {
      const { socket, sent, answer, push } = node();
      yield* Effect.gen(function* () {
        const slow = yield* slowly;
        yield* until(() => sent("eth_subscribe").length === 1);
        answer();
        yield* until(() => slow.ids.length === 1);
        const { ids, items } = yield* noting;
        yield* until(() => sent("eth_subscribe").length === 2);
        answer();
        yield* until(() => ids.length === 1);
        for (let block = 0; block < 12_000; block++) {
          push(block, "0xsub1");
          push(block, "0xsub2");
          if (block % 1_000 === 0) yield* settled;
        }
        yield* until(() => items.length === 12_000);
        assert.deepStrictEqual(ids, ["0xsub2"]);
        assert.deepStrictEqual(slow.ids, ["0xsub1"]);
        assert.strictEqual(sent("eth_subscribe").length, 2);
      }).pipe(over(socket));
    }),
  );
});
