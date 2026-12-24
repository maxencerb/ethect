/** A client on a socket that a test holds, on a clock that a test moves. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Queue } from "effect";
import { TestClock } from "effect/testing";
import * as Socket from "effect/socket/Socket";
import * as Connection from "../../src/server/connection.ts";
import * as Exchange from "../../src/server/exchange.ts";
import { request, topic } from "../harness/ownRelay.ts";

/** Lets everything that waits for no clock happen. */
const settled = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, {
  discard: true,
});

const connect = Effect.gen(function* () {
  const inbox = yield* Queue.unbounded<string>();
  const sent: Array<string> = [];
  const closed: Array<Socket.CloseEvent> = [];
  const state = { behind: 0 };
  const exchange = Exchange.make({
    keptFor: 7 * 24 * 60 * 60 * 1000,
    messagesPerTopic: 100,
    size: 200_000_000,
    topicsPerSocket: 1000,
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
    behind: () => state.behind,
    client: "did:key:z6Mk",
    exchange,
    limits: { requestsPerSecond: 10 },
    socket,
  }).pipe(Effect.scoped, Effect.forkScoped);
  const send = (...frames: ReadonlyArray<string>) =>
    Effect.andThen(Queue.offerAll(inbox, frames), settled);
  return { closed, send, sent, serving, state };
});

const follow = () => request("irn_subscribe", { topic: topic() });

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

  it.effect("is let go when it does not read what it asks for", () =>
    Effect.gen(function* () {
      const { closed, send, serving, state } = yield* connect;
      state.behind = 8_000_000;
      yield* send(follow());
      assert.lengthOf(closed, 0);
      state.behind = 8_000_001;
      yield* send(follow());
      assert.deepStrictEqual(
        closed.map(({ code, reason }) => [code, reason]),
        [[1008, "This client does not read"]],
      );
      assert.isDefined(serving.pollUnsafe());
    }),
  );
});
