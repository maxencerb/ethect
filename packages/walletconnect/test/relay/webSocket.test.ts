import { assert, describe, it } from "@effect/vitest";
import { Context, Effect, Exit, Fiber, Layer, Redacted, Scope } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { Relay } from "../../src/relay.ts";
import { store } from "../harness/app.ts";
import * as LiveRelay from "../harness/liveRelay.ts";

const topic = "0a".repeat(32);
const other = "0b".repeat(32);

const message = (text: string, more: Partial<Relay.Outgoing> = {}): Relay.Outgoing => ({
  topic,
  message: text,
  tag: 1108,
  ttl: 300,
  ...more,
});

/** Lets the other fibers run until `condition` holds. */
const until = (condition: () => boolean) =>
  Effect.repeat(Effect.yieldNow, { until: () => condition() });

/** Lets everything that waits for no clock happen. */
const settled = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, {
  discard: true,
});

/** A client of the relay, with an identity of its own unless a store is given. */
const client = (
  live: LiveRelay.LiveRelay,
  options: Partial<Relay.Options> & { readonly store?: KeyValueStore.KeyValueStore } = {},
) =>
  Effect.gen(function* () {
    const { store: given, ...rest } = options;
    const kept = given ?? (yield* store);
    const context = yield* Layer.build(
      Relay.webSocket({ url: "wss://relay.example.com", projectId: "abc", ...rest }).pipe(
        Layer.provide([live.layer, Layer.succeed(KeyValueStore.KeyValueStore)(kept)]),
      ),
    );
    return Context.get(context, Relay.Relay);
  });

/** Listens to a topic, and notes what comes. */
const listening = (relay: Relay.Relay["Service"], name = topic) =>
  Effect.gen(function* () {
    const heard: Array<string> = [];
    yield* relay.subscribe(name, ({ message }) => Effect.sync(() => void heard.push(message)));
    return heard;
  });

describe("a relay over a WebSocket", () => {
  it.effect("opens no socket before it has something to listen to or to say", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const relay = yield* client(live);
      yield* settled;
      assert.strictEqual(live.dialed.length, 0);
      yield* relay.publish(message("one"));
      assert.strictEqual(live.dialed.length, 1);
      // and closes it a second after the last use
      yield* TestClock.adjust("1 second");
      yield* until(() => live.sockets.size === 0);
      yield* TestClock.adjust("1 hour");
      assert.strictEqual(live.dialed.length, 1);
    }),
  );

  it.effect(
    "says who it is with a token for that relay, and asks for the reason of a refusal",
    () =>
      Effect.gen(function* () {
        const live = yield* LiveRelay.make;
        const relay = yield* client(live, { url: "wss://relay.example.com/v2?region=eu" });
        yield* relay.publish(message("one"));
        const [url] = live.dialed;
        assert.strictEqual(url!.searchParams.get("projectId"), "abc");
        assert.strictEqual(url!.searchParams.get("region"), "eu");
        assert.strictEqual(url!.searchParams.get("useOnCloseEvent"), "true");
        const [, claims] = url!.searchParams.get("auth")!.split(".");
        const { aud, exp, iat, iss, sub } = JSON.parse(
          Buffer.from(claims!, "base64url").toString(),
        );
        assert.deepStrictEqual(
          [aud, iat, exp],
          ["wss://relay.example.com/v2", 1798069190, 1798155590],
        );
        assert.strictEqual(iss, yield* relay.id);
        assert.match(sub, /^[0-9a-f]{64}$/);
      }),
  );

  it.effect("carries messages between two clients, with what the relay says of them", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const one = yield* client(live);
      const two = yield* client(live);
      const heard: Array<Relay.Incoming> = [];
      yield* two.subscribe(topic, (incoming) => Effect.sync(() => void heard.push(incoming)));
      const own = yield* listening(one);
      yield* one.publish(message("one", { prompt: true }));
      yield* one.publish(message("two", { tag: 0 }));
      yield* until(() => heard.length === 2);
      assert.deepStrictEqual(heard, [
        { topic, message: "one", tag: 1108, publishedAt: LiveRelay.START / 1000 },
        { topic, message: "two", tag: 0, publishedAt: LiveRelay.START / 1000 },
      ]);
      assert.deepStrictEqual(own, []);
      yield* until(() => live.unread(topic) === 0);
      assert.deepStrictEqual(live.asked("irn_publish")[0]?.params, {
        topic,
        message: "one",
        ttl: 300,
        tag: 1108,
        prompt: true,
      });
    }),
  );

  it.effect("has what was said before it listened", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const one = yield* client(live);
      yield* one.publish(message("one"));
      yield* one.publish(message("two"));
      const heard = yield* listening(yield* client(live));
      yield* until(() => heard.length === 2);
      assert.deepStrictEqual(heard, ["one", "two"]);
    }),
  );

  it.effect("tells the relay that a message was read once it was, and not before", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const one = yield* client(live);
      const kept = yield* store;
      const page = yield* Scope.make();
      const closing = yield* Scope.provide(client(live, { store: kept }), page);
      let given = 0;
      yield* closing
        .subscribe(topic, () =>
          Effect.andThen(
            Effect.sync(() => given++),
            Effect.never,
          ),
        )
        .pipe(Scope.provide(page));
      yield* one.publish(message("one"));
      yield* until(() => given === 1);
      yield* settled;
      assert.strictEqual(live.unread(topic), 1);
      yield* Scope.close(page, Exit.void);
      // the same program, started again: the message is still there for it
      const heard = yield* listening(yield* client(live, { store: kept }));
      yield* until(() => heard.length === 1 && live.unread(topic) === 0);
      assert.deepStrictEqual(heard, ["one"]);
    }),
  );

  it.effect("asks for the topics in batches the relay takes", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const relay = yield* client(live);
      yield* Effect.forEach(
        Array.from({ length: 501 }, (_, index) => index.toString(16).padStart(64, "0")),
        (name) => listening(relay, name),
        { concurrency: "unbounded" },
      );
      live.drop();
      yield* until(() => live.sockets.size === 0);
      yield* TestClock.adjust("1 second");
      yield* until(() => live.sockets.size === 1);
      yield* settled;
      const last = live.frames.slice(-2);
      assert.deepStrictEqual(
        last.map(({ method, params }) => [method, params.topics?.length]),
        [
          ["irn_batchSubscribe", 500],
          ["irn_subscribe", undefined],
        ],
      );
    }),
  );

  it.effect("sends nothing more for a topic that is left, and forgets what still comes", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const one = yield* client(live);
      const two = yield* client(live);
      yield* listening(two, other);
      const scope = yield* Scope.make();
      const heard = yield* Scope.provide(listening(two), scope);
      yield* Scope.close(scope, Exit.void);
      yield* one.publish(message("one"));
      yield* until(() => live.unread(topic) === 0);
      assert.deepStrictEqual(heard, []);
    }),
  );
});

describe("a socket that is lost", () => {
  it.effect("is opened again, and nothing is missed", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const one = yield* client(live);
      const two = yield* client(live);
      const heard = yield* listening(two);
      yield* TestClock.adjust("10 seconds");
      live.drop();
      yield* one.publish(message("one"));
      yield* until(() => heard.length === 1);
      // it had lasted: no time is lost
      assert.deepStrictEqual(heard, ["one"]);
    }),
  );

  it.effect("under a message has the message sent on the next one", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const one = yield* client(live);
      live.silent = true;
      const publishing = yield* Effect.forkChild(one.publish(message("one")));
      yield* until(() => live.sockets.size === 1);
      yield* settled;
      live.drop();
      live.silent = false;
      yield* until(() => live.sockets.size === 0);
      yield* TestClock.adjust("500 millis");
      yield* Fiber.join(publishing);
      const heard = yield* listening(yield* client(live));
      yield* until(() => heard.length === 1);
    }),
  );

  it.effect("is tried again after longer and longer, five seconds at most", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      live.unreachable = true;
      const relay = yield* client(live, { patience: "1 minute" });
      const failing = yield* Effect.forkChild(Effect.flip(relay.publish(message("one"))));
      const dials: Array<number> = [];
      for (let second = 0; second < 60; second++) {
        yield* settled;
        dials.push(live.dialed.length);
        yield* TestClock.adjust("1 second");
      }
      assert.isBelow(dials.at(-1)!, 20);
      assert.isAbove(dials.at(-1)!, 10);
      const error = yield* Fiber.join(failing);
      assert.strictEqual(error.reason, "Unreachable");
      assert.include(error.message, "relay.example.com cannot be reached");
      assert.include(error.message, "It is still being tried");
    }),
  );

  it.effect("and says nothing is found by a question it does not answer", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const heard = yield* listening(yield* client(live));
      yield* TestClock.adjust("20 seconds");
      live.silent = true;
      yield* TestClock.adjust("45 seconds");
      yield* until(() => live.dialed.length > 1);
      live.silent = false;
      yield* TestClock.adjust("20 seconds");
      const one = yield* client(live);
      yield* one.publish(message("one"));
      yield* until(() => heard.length === 1);
    }),
  );

  it.effect("while nothing is wrong costs a question every half a minute, and no socket", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      yield* listening(yield* client(live));
      for (let round = 0; round < 60; round++) {
        yield* TestClock.adjust("5 seconds");
        yield* settled;
      }
      assert.strictEqual(live.dialed.length, 1);
      assert.isAtMost(live.frames.length, 12);
    }),
  );
});

describe("a relay that refuses", () => {
  for (const [said, reason, advice] of [
    ["Project not found", "ProjectId", "Check the id"],
    ["Project ID is missing", "ProjectId", "Check the id"],
    [
      "JWT validation error: JWT Token is expired: Some(..)",
      "Refused",
      "the clock of this machine",
    ],
  ] as const) {
    it.effect(`with "${said}" is ${reason}, and is not asked again and again`, () =>
      Effect.gen(function* () {
        const live = yield* LiveRelay.make;
        live.refusal = said;
        const relay = yield* client(live);
        const [publishing, subscribing] = yield* Effect.all(
          [Effect.flip(relay.publish(message("one"))), Effect.flip(listening(relay))],
          { concurrency: "unbounded" },
        );
        for (const error of [publishing, subscribing]) {
          assert.strictEqual(error.reason, reason);
          assert.include(error.message, said);
          assert.include(error.message, advice);
        }
        const dialed = live.dialed.length;
        yield* TestClock.adjust("4 minutes");
        yield* settled;
        assert.strictEqual(live.dialed.length, dialed);
        // the next call tries again
        live.refusal = undefined;
        yield* relay.publish(message("two"));
      }),
    );
  }

  it.effect("a call says which one, and why", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const relay = yield* client(live);
      const short = yield* Effect.flip(relay.publish(message("one", { ttl: 1 })));
      assert.strictEqual(short.reason, "Refused");
      assert.include(short.message, "refused irn_publish: Message: TtlTooShort");
      // one it could not read is answered with the id 0
      const unread = yield* Effect.flip(relay.publish(message("one", { tag: "?" as never })));
      assert.include(unread.message, "Failed to deserialize request");
      const long = yield* Effect.flip(relay.publish(message("a".repeat(399_001))));
      assert.include(long.message, "399001 characters once sealed, and 399000 at most");
    }),
  );

  it.effect("a third client on a topic is told what to do", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      yield* listening(yield* client(live));
      yield* listening(yield* client(live));
      const error = yield* Effect.flip((yield* client(live)).publish(message("one")));
      assert.strictEqual(error.reason, "Refused");
      assert.include(error.message, "already has its two sides");
    }),
  );
});

describe("the identity", () => {
  it.effect("is drawn once, and kept in the store", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const kept = yield* store;
      const one = yield* client(live, { store: kept });
      const id = yield* one.id;
      assert.strictEqual(yield* (yield* client(live, { store: kept })).id, id);
      assert.notStrictEqual(yield* (yield* client(live)).id, id);
      assert.deepStrictEqual(yield* Effect.orDie(kept.keys), ["walletconnect/relay"]);
    }),
  );

  it.effect("that cannot be kept fails what needs it with `Storage`", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const refused = Effect.fail(
        new KeyValueStore.KeyValueStoreError({ method: "get", message: "no" }),
      );
      const kept = { ...(yield* store), get: () => refused };
      const relay = yield* client(live, { store: kept });
      assert.strictEqual((yield* Effect.flip(relay.id)).reason, "Storage");
      const publishing = yield* Effect.forkChild(Effect.flip(relay.publish(message("one"))));
      yield* settled;
      yield* TestClock.adjust("30 seconds");
      assert.strictEqual((yield* Fiber.join(publishing)).reason, "Storage");
      assert.strictEqual(live.dialed.length, 0);
    }),
  );
});

describe("a URL", () => {
  it.effect("that is none, or that a socket cannot open, is said", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const relay = yield* client(live, { url: "not a url", patience: "2 seconds" });
      const publishing = yield* Effect.forkChild(Effect.flip(relay.publish(message("one"))));
      yield* settled;
      yield* TestClock.adjust("2 seconds");
      const error = yield* Fiber.join(publishing);
      assert.strictEqual(error.reason, "Unreachable");
      assert.include(error.message, "this is not a URL");
    }),
  );

  it.effect("that is secret is in no failure", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      live.unreachable = true;
      const url = Redacted.make("wss://marker.example.com/marker?key=marker");
      const relay = yield* client(live, { url, patience: "2 seconds" });
      const publishing = yield* Effect.forkChild(Effect.flip(relay.publish(message("one"))));
      yield* settled;
      yield* TestClock.adjust("2 seconds");
      const error = yield* Fiber.join(publishing);
      assert.notInclude(`${error.message}${JSON.stringify(error)}`, "marker");
      assert.include(error.message, "The relay <redacted> cannot be reached");
    }),
  );
});
