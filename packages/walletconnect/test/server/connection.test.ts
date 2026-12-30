/** A client on a socket that a test holds, on a clock that a test moves. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Queue } from "effect";
import { TestClock } from "effect/testing";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Socket from "effect/socket/Socket";
import * as Connection from "../../src/server/connection.ts";
import * as Exchange from "../../src/server/exchange.ts";
import * as Wire from "../../src/server/wire.ts";
import { request, topic } from "../harness/ownRelay.ts";

/** Lets everything that waits for no clock happen. */
const settled = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, {
  discard: true,
});

const connect = Effect.gen(function* () {
  const inbox = yield* Queue.unbounded<string>();
  const sent: Array<string> = [];
  const closed: Array<Socket.CloseEvent> = [];
  /** How many times it was told why, each time its connection was ended. */
  const hungUp: Array<number> = [];
  const state = { behind: 0, coming: (_bytes: number) => {} };
  const waiting = { total: 0 };
  const exchange = Exchange.make({
    keptFor: 7 * 24 * 60 * 60 * 1000,
    messagesPerTopic: 100,
    size: 200_000_000,
    topics: 500_000,
    topicsPerSocket: 1000,
    unacknowledged: 100_000_000,
  });
  const socket = Socket.make({
    reader: Effect.succeed({
      pull: Queue.takeAll(inbox),
      upgrade: () => Effect.die("not asked for"),
    }),
    writer: Effect.succeed({
      write: (chunk) =>
        Effect.sync(() => {
          if (Socket.isCloseEvent(chunk)) closed.push(chunk);
          else sent.push(String(chunk));
        }),
      writeAll: (chunks) => Effect.sync(() => void sent.push(...chunks.map(String))),
    }),
  });
  const serving = yield* Connection.serve({
    client: "did:key:z6Mk",
    exchange,
    limits: { message: undefined, requestsPerSecond: 10 },
    socket,
    waiting,
    wire: {
      behind: () => state.behind,
      coming: (each) => Effect.sync(() => void (state.coming = each)),
      hangUp: Effect.sync(() => void hungUp.push(closed.length)),
    },
  }).pipe(Effect.scoped, Effect.forkScoped);
  const send = (...frames: ReadonlyArray<string>) =>
    Effect.andThen(Queue.offerAll(inbox, frames), settled);
  return { closed, exchange, hungUp, send, sent, serving, state, waiting };
});

const follow = () => request("irn_subscribe", { topic: topic() });

describe("the connection under a socket", () => {
  it.effect("says nothing of what waits, on a platform that does not give it", () =>
    Effect.gen(function* () {
      const request = HttpServerRequest.fromWeb(new Request("http://localhost"));
      const wire = Wire.of(request);
      yield* wire.coming(() => assert.fail("nothing is counted"));
      assert.strictEqual(wire.behind(), 0);
      yield* wire.hangUp;
    }),
  );
});

describe("a client on its socket", () => {
  it.effect("hears something every 30 seconds, or the SDK leaves", () =>
    Effect.gen(function* () {
      const { sent } = yield* connect;
      yield* settled;
      for (const count of [1, 2, 3]) {
        yield* TestClock.adjust("30 seconds");
        yield* settled;
        assert.lengthOf(sent, count);
        assert.strictEqual(JSON.parse(sent[count - 1]!).method, "irn_ping");
      }
    }),
  );

  it.effect("cannot save up while it is quiet", () =>
    Effect.gen(function* () {
      const { send, sent } = yield* connect;
      yield* send(follow());
      yield* TestClock.adjust("29 seconds");
      yield* send(follow());
      sent.length = 0;
      yield* send(...Array.from({ length: 30 }, follow));
      assert.isAtMost(sent.length, 10);
    }),
  );

  it.effect("pays for each topic of a list", () =>
    Effect.gen(function* () {
      const { send, sent } = yield* connect;
      const topics = Array.from({ length: 200 }, topic);
      yield* send(request("irn_batchSubscribe", { topics }), follow());
      assert.lengthOf(sent, 1);
      yield* TestClock.adjust("2 seconds");
      yield* settled;
      assert.lengthOf(sent, 2);
    }),
  );

  it.effect("is answered at once after it read much", () =>
    Effect.gen(function* () {
      const { exchange, send, sent } = yield* connect;
      const room = topic();
      yield* send(request("irn_subscribe", { topic: room }));
      const app = exchange.join(
        "app",
        () => {},
        () => {},
      );
      for (let count = 0; count < 60; count++) {
        exchange.publish(app, { topic: room, message: "a", tag: 1108 }, 300, 0);
      }
      yield* settled;
      const given = sent.splice(0).slice(1);
      assert.lengthOf(given, 60);
      const read = given.map((text) => JSON.stringify({ id: JSON.parse(text).id, result: true }));
      yield* send(...read, follow());
      assert.lengthOf(sent, 1);
    }),
  );

  it.effect("has no frame read that is longer than any it needs", () =>
    Effect.gen(function* () {
      const { send, sent } = yield* connect;
      const more = { topic: topic(), more: "a".repeat(1_000_000) };
      yield* send(request("irn_subscribe", more));
      assert.strictEqual(JSON.parse(sent[0]!).id, 0);
    }),
  );

  it.effect("is answered as fast as it is allowed to ask", () =>
    Effect.gen(function* () {
      const { send, sent } = yield* connect;
      // each counts for 1.1, and its length
      yield* send(...Array.from({ length: 30 }, follow));
      assert.lengthOf(sent, 10);
      yield* TestClock.adjust("1 second");
      yield* settled;
      assert.isAtLeast(sent.length, 18);
      assert.isAtMost(sent.length, 20);
      yield* TestClock.adjust("2 seconds");
      yield* settled;
      assert.isAtLeast(sent.length, 29);
    }),
  );

  it.effect("waits longer after a frame of a megabyte than after a short one", () =>
    Effect.gen(function* () {
      const { send, sent } = yield* connect;
      yield* send(`"${"a".repeat(999_000)}"`);
      yield* send(follow());
      assert.lengthOf(sent, 1);
      yield* TestClock.adjust("3 seconds");
      yield* settled;
      assert.lengthOf(sent, 1);
      yield* TestClock.adjust("2 seconds");
      yield* settled;
      assert.lengthOf(sent, 2);
    }),
  );

  it.effect("is not counted for saying what it read, and is for saying what it did not", () =>
    Effect.gen(function* () {
      const { send, sent } = yield* connect;
      const none = (id: number) => `{"id":${1766530000000000 + id},"jsonrpc":"2.0","result":true}`;
      yield* send(...Array.from({ length: 30 }, (_, id) => none(id)));
      yield* send(follow());
      assert.lengthOf(sent, 0);
      yield* TestClock.adjust("3 seconds");
      yield* settled;
      assert.lengthOf(sent, 1);
    }),
  );

  it.effect("is let go when a frame of it goes on and on, and not for many short ones", () =>
    Effect.gen(function* () {
      const { closed, send, state } = yield* connect;
      for (let count = 0; count < 9; count++) {
        state.coming(1_000_000);
        yield* send(follow());
      }
      state.coming(4_000_000);
      yield* settled;
      assert.lengthOf(closed, 0);
      state.coming(1);
      yield* settled;
      assert.deepStrictEqual(
        closed.map(({ code }) => code),
        [1009],
      );
    }),
  );

  it.effect("counts with the others, and is let go when it has much and all have too much", () =>
    Effect.gen(function* () {
      const { closed, send, state, waiting } = yield* connect;
      state.behind = 60_000;
      yield* send(follow());
      waiting.total += 200_000_000;
      state.behind = 0;
      yield* send(follow());
      // one that has little goes on
      assert.lengthOf(closed, 0);
      state.behind = 60_000;
      // it asks nothing more, and is looked at all the same
      yield* TestClock.adjust("30 seconds");
      yield* settled;
      assert.deepStrictEqual(
        closed.map(({ code }) => code),
        [1013],
      );
      assert.strictEqual(waiting.total, 200_000_000);
    }),
  );

  it.effect("is let go when it does not read what it asks for", () =>
    Effect.gen(function* () {
      const { closed, hungUp, send, sent, serving, state } = yield* connect;
      // the answer that is on its way counts too
      state.behind = 7_999_000;
      yield* send(follow());
      assert.lengthOf(closed, 0);
      state.behind = 8_000_001;
      yield* send(follow());
      const count = sent.length;
      yield* send(follow());
      // nothing more is read of it, and it knows why before the connection ends
      assert.lengthOf(sent, count);
      assert.deepStrictEqual(hungUp, [1]);
      assert.deepStrictEqual(
        closed.map(({ code, reason }) => [code, reason]),
        [[1008, "This client does not read"]],
      );
      assert.isDefined(serving.pollUnsafe());
    }),
  );
});
