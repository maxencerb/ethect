import { assert, describe, it } from "@effect/vitest";
import {
  Context,
  DateTime,
  Effect,
  Exit,
  Fiber,
  Latch,
  Layer,
  Redacted,
  Scope,
  Stream,
} from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { Relay } from "../../src/relay.ts";
import { store } from "../harness/app.ts";
import { drowsy, settled } from "../harness/clock.ts";
import * as LiveRelay from "../harness/liveRelay.ts";
import * as Page from "../harness/page.ts";
import { listening, topic } from "../harness/tap.ts";

const other = "0b".repeat(32);

const message = (text: string, more: Partial<Relay.Outgoing> = {}): Relay.Outgoing => ({
  topic,
  message: text,
  tag: 1108,
  ttl: 300,
  ...more,
});

/** Lets the other fibers run until `condition` holds. Nothing here takes ten thousand turns. */
const until = (condition: () => boolean) =>
  Effect.gen(function* () {
    for (let turn = 0; !condition(); turn++) {
      if (turn === 10_000) return assert.fail(`It never came to be: ${condition.toString()}`);
      yield* Effect.yieldNow;
    }
  });

/** A client of the relay, with an identity of its own unless a store is given. */
const client = (
  live: LiveRelay.LiveRelay,
  options: Relay.Options & {
    readonly url?: string | URL | Redacted.Redacted<string>;
    readonly store?: KeyValueStore.KeyValueStore;
  } = {},
) =>
  Effect.gen(function* () {
    const { store: given, url = "wss://relay.example.com", ...rest } = options;
    const kept = given ?? (yield* store);
    const context = yield* Layer.build(
      Relay.webSocket(url, { projectId: "abc", ...rest }).pipe(
        Layer.provide([live.layer, Layer.succeed(KeyValueStore.KeyValueStore)(kept)]),
      ),
    );
    return Context.get(context, Relay.Relay);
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
        const relay = yield* client(live, {
          url: new URL("wss://relay.example.com/v2?region=eu"),
        });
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

  it.effect("says so on the connection the message came by, and on no other", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const gates = [yield* Latch.make(false), yield* Latch.make(false)];
      let given = 0;
      yield* (yield* client(live)).subscribe(topic, () =>
        Effect.suspend(() => gates[given++]?.await ?? Effect.void),
      );
      yield* TestClock.adjust("10 seconds");
      yield* (yield* client(live)).publish(message("one"));
      yield* until(() => given === 1);
      live.drop();
      yield* until(() => live.asked("irn_subscribe").length === 2);
      yield* settled;
      const answers = () => live.frames.filter(({ result }) => result === true).length;
      yield* gates[0]!.open;
      yield* until(() => given === 2);
      yield* settled;
      // the relay gave it again on this one: the answer for the first would be for nothing it knows
      assert.strictEqual(answers(), 0);
      yield* gates[1]!.open;
      yield* until(() => live.unread(topic) === 0);
      assert.strictEqual(answers(), 1);
    }),
  );

  it.effect("does not wait for one who left before reading", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const relay = yield* client(live);
      const leaving = yield* Scope.make();
      let given = 0;
      yield* relay
        .subscribe(topic, () =>
          Effect.andThen(
            Effect.sync(() => given++),
            Effect.never,
          ),
        )
        .pipe(Scope.provide(leaving));
      const heard = yield* listening(relay);
      const one = yield* client(live);
      yield* one.publish(message("one"));
      yield* one.publish(message("two"));
      yield* until(() => given === 1 && heard.length === 2);
      yield* settled;
      assert.strictEqual(live.unread(topic), 2);
      yield* Scope.close(leaving, Exit.void);
      yield* until(() => live.unread(topic) === 0);
    }),
  );

  it.effect("in this process too a payment past its time is neither sent nor kept", () =>
    Effect.gen(function* () {
      const relay = Context.get(yield* Layer.build(Relay.memory), Relay.Relay);
      const here = yield* listening(relay);
      const pay = relay.publish(message("pay", { until: 1_000 }));
      yield* TestClock.adjust("1 second");
      const result = yield* Effect.result(pay);
      yield* relay.publish(message("next"));
      const later = yield* listening(relay);
      yield* relay.refresh(topic);
      assert.deepStrictEqual(here, ["next"]);
      assert.deepStrictEqual(later, ["next"]);
      assert(result._tag === "Failure");
      assert.strictEqual(result.failure.reason._tag, "Unreachable");
    }),
  );

  for (const where of ["over a socket", "in this process"]) {
    it.effect(`${where} is asked for what it kept, and is done once that was read`, () =>
      Effect.gen(function* () {
        const live = yield* LiveRelay.make;
        const relay = yield* where === "over a socket"
          ? client(live)
          : Effect.map(Layer.build(Relay.memory), (context) => Context.get(context, Relay.Relay));
        const sender = where === "over a socket" ? yield* client(live) : relay;
        yield* sender.publish(message("the end"));
        const gate = yield* Latch.make(false);
        const read: Array<string> = [];
        yield* relay.subscribe(topic, ({ message }) =>
          Effect.map(gate.await, () => void read.push(message)),
        );
        const asking = yield* Effect.forkChild(relay.refresh(topic));
        yield* settled;
        assert.isUndefined(asking.pollUnsafe());
        yield* gate.open;
        yield* Fiber.join(asking);
        assert.deepStrictEqual(read, ["the end"]);
      }),
    );
  }

  describe("asked for what it kept", () => {
    /** Follows a topic, and asks for its messages while `during` holds. */
    const asking = (live: LiveRelay.LiveRelay, relay: Relay.Relay["Service"]) =>
      Effect.gen(function* () {
        const before = live.asked("irn_subscribe").length;
        const fiber = yield* Effect.forkChild(relay.refresh(topic));
        yield* until(() => live.asked("irn_subscribe").length > before);
        yield* settled;
        assert.isUndefined(fiber.pollUnsafe());
        return Fiber.join(fiber);
      });

    it.effect(
      "is done when nobody listens to the topic any more: the relay never followed it",
      () =>
        Effect.gen(function* () {
          const live = yield* LiveRelay.make;
          const relay = yield* client(live);
          const leaving = yield* Scope.make();
          live.unanswered.add("irn_subscribe");
          yield* Effect.forkChild(Scope.provide(listening(relay), leaving));
          yield* until(() => live.asked("irn_subscribe").length === 1);
          live.unanswered.clear();
          const asked = yield* asking(live, relay);
          yield* Scope.close(leaving, Exit.void);
          yield* asked;
        }),
    );

    it.effect("is done when who had to read a message left", () =>
      Effect.gen(function* () {
        const live = yield* LiveRelay.make;
        const relay = yield* client(live);
        const leaving = yield* Scope.make();
        yield* (yield* client(live)).publish(message("one"));
        yield* Scope.provide(
          relay.subscribe(topic, () => Effect.never),
          leaving,
        );
        const asked = yield* asking(live, relay);
        yield* Scope.close(leaving, Exit.void);
        yield* asked;
      }),
    );

    it.effect("on a socket that is new waits until the relay follows the topic there", () =>
      Effect.gen(function* () {
        const live = yield* LiveRelay.make;
        const relay = yield* client(live);
        yield* listening(relay);
        yield* TestClock.adjust("10 seconds");
        live.unanswered.add("irn_subscribe");
        live.drop();
        yield* until(() => live.dialed.length === 2 && live.asked("irn_subscribe").length === 2);
        live.unanswered.clear();
        const asked = yield* asking(live, relay);
        live.drop();
        yield* TestClock.adjust("5 seconds");
        yield* asked;
      }),
    );
  });

  it.effect("that is closed says so to who waits, and to every call after", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      live.unanswered.add("irn_publish");
      const page = yield* Scope.make();
      const relay = yield* Scope.provide(client(live), page);
      const sent = yield* Effect.forkChild(Effect.flip(relay.publish(message("one"))));
      yield* until(() => live.asked("irn_publish").length === 1);
      yield* Scope.close(page, Exit.void);
      assert.strictEqual((yield* Fiber.join(sent)).reason._tag, "Unconfirmed");
      const error = yield* Effect.flip(relay.publish(message("two")));
      assert.strictEqual(error.reason._tag, "Closed");
      assert.include(error.message, "ManagedRuntime");
      assert.strictEqual((yield* Effect.flip(listening(relay))).reason._tag, "Closed");
      assert.strictEqual((yield* Effect.flip(relay.refresh(topic))).reason._tag, "Closed");
    }),
  );

  it.effect("takes no message that is too long for it", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const relay = yield* client(live);
      const error = yield* Effect.flip(relay.publish(message("a".repeat(400_000))));
      assert.strictEqual(error.reason._tag, "TooLong");
      assert.strictEqual(live.dialed.length, 0);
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

  it.effect("leaves what comes for a topic that is left to who listens to it later", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const one = yield* client(live);
      const two = yield* client(live);
      // the only topic: the relay is not told that it is left, since the socket closes in a second
      const heard = yield* Effect.scoped(listening(two));
      yield* one.publish(message("one"));
      yield* settled;
      assert.deepStrictEqual([heard, live.asked("irn_unsubscribe")], [[], []]);
      assert.strictEqual(live.unread(topic), 1);
      // on the same socket: a part of a page that is closed and opened again
      const again = yield* listening(two);
      yield* until(() => again.length === 1 && live.unread(topic) === 0);
      assert.strictEqual(live.dialed.length, 2);
    }),
  );

  it.effect("tells the relay that a topic is left, when it listens to others", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const relay = yield* client(live);
      yield* listening(relay, other);
      yield* Effect.scoped(listening(relay));
      yield* until(() => live.asked("irn_unsubscribe").length === 1);
      assert.strictEqual(live.asked("irn_unsubscribe")[0]?.params.topic, topic);
    }),
  );

  for (const requestTimeout of ["120", 0, Number.NaN, -1, -2n, "0 seconds"] as const) {
    it.effect(
      `with a \`requestTimeout\` of ${requestTimeout} fails each call, and opens nothing`,
      () =>
        Effect.gen(function* () {
          const live = yield* LiveRelay.make;
          const relay = yield* client(live, { requestTimeout: requestTimeout as "1 minute" });
          for (const asked of [
            relay.publish(message("one")),
            relay.refresh(topic),
            Effect.scoped(listening(relay)),
          ]) {
            const error = yield* Effect.flip(asked);
            assert.deepStrictEqual(error.reason, { _tag: "InvalidOption" });
            assert.include(error.message, "`requestTimeout` is a duration above zero");
          }
          assert.lengthOf(live.dialed, 0);
        }),
    );
  }

  it.effect("goes on after a frame it cannot read, of an answer or of a message", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const relay = yield* client(live);
      const heard = yield* listening(relay);
      const [socket] = live.sockets;
      const nested = JSON.parse(`${"[".repeat(5_000)}${"]".repeat(5_000)}`) as unknown;
      for (const id of [{ toString: 1 }, nested]) {
        socket!.say({ id, jsonrpc: "2.0", result: true });
        socket!.say({ id, jsonrpc: "2.0", method: "irn_subscription", params: {} });
        yield* settled;
      }
      yield* (yield* client(live)).publish(message("one"));
      yield* until(() => heard.length === 1);
      yield* relay.publish(message("two"));
      assert.strictEqual(live.dialed.length, 2);
    }),
  );

  it.effect("leaves with the relay what comes faster than it is read, and misses none of it", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const relay = yield* client(live);
      const reads = Latch.makeUnsafe(false);
      const heard: Array<string> = [];
      yield* relay.subscribe(topic, ({ message }) =>
        Effect.andThen(
          reads.await,
          Effect.sync(() => void heard.push(message.slice(0, 2))),
        ),
      );
      const others = yield* listening(relay, other);
      const one = yield* client(live);
      const names = Array.from({ length: 40 }, (_, i) => String(10 + i));
      for (const name of names) yield* one.publish(message(name + "a".repeat(99_998)));
      // another topic has nobody to wait for
      yield* one.publish(message("one", { topic: other }));
      yield* until(() => others.length === 1);
      const asked = () =>
        live.asked("irn_subscribe").filter(({ params }) => params.topic === topic);
      assert.strictEqual(asked().length, 1);
      const refreshed = yield* Effect.forkChild(relay.refresh(topic));
      yield* settled;
      yield* reads.open;
      yield* until(() => live.unread(topic) === 0);
      yield* Fiber.join(refreshed);
      assert.deepStrictEqual(heard, names);
      assert.isAbove(asked().length, 2);
      assert.strictEqual(live.dialed.length, 2);
    }),
  );

  it.effect("reads no frame that is longer than any of a relay, and goes on", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const relay = yield* client(live);
      const heard = yield* listening(relay);
      const [socket] = live.sockets;
      const say = (message: string, id: number) =>
        socket!.say({
          id,
          jsonrpc: "2.0",
          method: "irn_subscription",
          params: { id: "x", data: { topic, message, tag: 1108, publishedAt: 1 } },
        });
      say("a".repeat(1_000_000), 1);
      say("b".repeat(900_000), 2);
      yield* until(() => heard.length > 0);
      yield* settled;
      assert.deepStrictEqual(
        heard.map((text) => [text[0], text.length]),
        [["b", 900_000]],
      );
    }),
  );

  it.effect("goes on after a reader that died", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const heard: Array<string> = [];
      yield* (yield* client(live)).subscribe(topic, ({ message }) =>
        message === "one"
          ? Effect.die(new Error("a fault of the program"))
          : Effect.sync(() => void heard.push(message)),
      );
      const one = yield* client(live);
      yield* one.publish(message("one"));
      yield* one.publish(message("two"));
      yield* until(() => heard.length === 1);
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

  it.effect("sends no message once its time is over, though it is back", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      live.unreachable = true;
      const relay = yield* client(live);
      const publishing = yield* Effect.forkChild(
        Effect.flip(relay.publish(message("pay", { until: LiveRelay.START + 10_000 }))),
      );
      yield* TestClock.adjust("9 seconds");
      assert.isUndefined(publishing.pollUnsafe());
      yield* TestClock.adjust("1 second");
      const error = yield* Fiber.join(publishing);
      assert.strictEqual(error.reason._tag, "Unreachable");
      assert.include(error.message, "Nothing was sent");
      live.unreachable = false;
      yield* TestClock.adjust("20 seconds");
      assert.lengthOf(live.asked("irn_publish"), 0);
    }),
  );

  it.effect("is tried again after longer and longer, five seconds at most", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      live.unreachable = true;
      const relay = yield* client(live, { requestTimeout: "1 minute" });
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
      assert.strictEqual(error.reason._tag, "Unreachable");
      assert.include(error.message, "relay.example.com cannot be reached");
      assert.include(error.message, "Nothing was sent");
    }),
  );

  it.effect("that neither opens nor fails is given up after ten seconds", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      live.hanging = true;
      const publishing = yield* Effect.forkChild((yield* client(live)).publish(message("one")));
      yield* until(() => live.dialed.length === 1);
      live.hanging = false;
      yield* TestClock.adjust("9 seconds");
      assert.strictEqual(live.dialed.length, 1);
      yield* TestClock.adjust("1 second");
      yield* until(() => live.dialed.length === 2);
      yield* Fiber.join(publishing);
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

describe("a relay that closes a socket it had served", () => {
  /** A client that listens, and what it hears. Its socket has lasted when it is closed. */
  const closed = (code: number, reason?: string) =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const heard = yield* listening(yield* client(live));
      yield* TestClock.adjust("10 seconds");
      live.drop(code, reason);
      yield* until(() => live.sockets.size === 0);
      yield* until(() => live.sockets.size === 1);
      yield* (yield* client(live)).publish(message("one"));
      yield* until(() => heard.length === 1);
      return live;
    });

  for (const code of [1000, 1001, 1006, 1011, 1013, 4010]) {
    it.effect(`with ${code} is called again at once`, () => closed(code));
  }

  it.effect("because the token ran out is called again at once, with a new one", () =>
    Effect.gen(function* () {
      const live = yield* closed(3000, "JWT validation error: JWT Token is expired");
      const tokens = live.dialed.map(({ searchParams }) => searchParams.get("auth"));
      assert.strictEqual(new Set(tokens).size, tokens.length);
    }),
  );
});

describe("a message that went out", () => {
  const published = (live: LiveRelay.LiveRelay) =>
    live.asked("irn_publish").map(({ params }) => params.message as string);

  it.effect("is waited for, and sent again on each connection until the relay says it has it", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      live.unanswered.add("irn_publish");
      const one = yield* client(live);
      const publishing = yield* Effect.forkChild(one.publish(message("pay", { ttl: 900 })));
      yield* until(() => published(live).length === 1);
      // far longer than a call waits for a relay that takes nothing
      for (let round = 0; round < 24; round++) {
        yield* TestClock.adjust("5 seconds");
        yield* settled;
      }
      assert.isUndefined(publishing.pollUnsafe());
      assert.isAbove(live.dialed.length, 2);
      assert.deepStrictEqual([...new Set(published(live))], ["pay"]);
      live.unanswered.clear();
      for (let round = 0; round < 4; round++) {
        yield* TestClock.adjust("5 seconds");
        yield* settled;
      }
      yield* Fiber.join(publishing);
    }),
  );

  it.effect("and that the relay never says it has is `Unconfirmed` once it is no longer good", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      live.unanswered.add("irn_publish");
      const one = yield* client(live);
      const failing = yield* Effect.forkChild(Effect.flip(one.publish(message("pay"))));
      yield* until(() => published(live).length === 1);
      yield* TestClock.adjust("299 seconds");
      assert.isUndefined(failing.pollUnsafe());
      yield* TestClock.adjust("1 second");
      const error = yield* Fiber.join(failing);
      assert.strictEqual(error.reason._tag, "Unconfirmed");
      assert.include(error.message, "the other side may have it");
    }),
  );

  it.effect("is not refused for certain when it was sent twice", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      live.unanswered.add("irn_publish");
      const one = yield* client(live);
      yield* listening(one, other);
      yield* TestClock.adjust("10 seconds");
      const failing = yield* Effect.forkChild(Effect.flip(one.publish(message("pay"))));
      yield* until(() => published(live).length === 1);
      live.unanswered.clear();
      live.saying.set("irn_publish", { error: { code: -32000, message: "Duplicate" } });
      live.drop();
      const error = yield* Fiber.join(failing);
      assert.strictEqual(error.reason._tag, "Unconfirmed");
      assert.include(error.message, "Duplicate");
    }),
  );

  it.effect("goes on when the next connection is refused: the relay may have it", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      live.unanswered.add("irn_publish");
      const one = yield* client(live);
      yield* listening(one, other);
      yield* TestClock.adjust("10 seconds");
      const publishing = yield* Effect.forkChild(one.publish(message("pay")));
      yield* until(() => published(live).length === 1);
      live.refusal = "Project not found";
      live.drop();
      yield* until(() => live.dialed.length === 2);
      yield* settled;
      // another one, which nobody has, is told at once
      const error = yield* Effect.flip(one.publish(message("next")));
      assert.strictEqual(error.reason._tag, "ProjectId");
      yield* settled;
      assert.isUndefined(publishing.pollUnsafe());
    }),
  );

  it.effect("is not one that no socket took: that one is never sent once it failed", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      live.unreachable = true;
      const one = yield* client(live);
      const failing = yield* Effect.forkChild(Effect.flip(one.publish(message("pay"))));
      yield* settled;
      yield* TestClock.adjust("30 seconds");
      const error = yield* Fiber.join(failing);
      assert.strictEqual(error.reason._tag, "Unreachable");
      assert.include(error.message, "Nothing was sent");
      live.unreachable = false;
      yield* TestClock.adjust("10 seconds");
      yield* one.publish(message("next"));
      assert.deepStrictEqual(published(live), ["next"]);
    }),
  );
});

describe("a machine that was away", () => {
  /** A client that listens, on a machine that sleeps, with a socket that is dead and says nothing. */
  const asleep = (live: LiveRelay.LiveRelay, sleep: (millis: number) => void) =>
    Effect.gen(function* () {
      const page = yield* client(live);
      const heard = yield* listening(page);
      const phone = yield* client(live);
      yield* phone.publish(message("zero"));
      yield* until(() => heard.length === 1);
      yield* TestClock.adjust("6 seconds");
      live.lose(yield* page.id);
      live.away.clear();
      yield* phone.publish(message("one", { ttl: 900 }));
      yield* settled;
      sleep(600_000);
      return { heard, dials: live.dialed.length };
    });

  it.effect("opens a new socket as soon as it is awake", () =>
    drowsy((sleep) =>
      Effect.gen(function* () {
        const live = yield* LiveRelay.make;
        const { heard } = yield* asleep(live, sleep);
        // the timer that was running, and no question with 10 seconds to answer it
        yield* TestClock.adjust("5 seconds");
        yield* until(() => heard.length === 2);
        assert.deepStrictEqual(heard, ["zero", "one"]);
      }),
    ),
  );

  it.effect(
    "whose clock is set back an hour opens a new socket: how old the last word is, nobody knows",
    () =>
      drowsy((sleep) =>
        Effect.gen(function* () {
          const live = yield* LiveRelay.make;
          const page = yield* client(live);
          const heard = yield* listening(page);
          const phone = yield* client(live);
          yield* TestClock.adjust("6 seconds");
          // a time server sets the clock, and then the socket dies with nothing to say so
          sleep(-3_600_000);
          yield* TestClock.adjust("5 seconds");
          yield* settled;
          live.lose(yield* page.id);
          live.away.clear();
          yield* phone.publish(message("one", { ttl: 900 }));
          for (let round = 0; round < 12; round++) {
            yield* TestClock.adjust("5 seconds");
            yield* settled;
          }
          assert.deepStrictEqual(heard, ["one"]);
        }),
      ),
  );

  it.effect("asks first when it is a page that is not in front, whose timers are always late", () =>
    drowsy((sleep) =>
      Effect.gen(function* () {
        const page = yield* Page.install;
        page.state = "hidden";
        const live = yield* LiveRelay.make;
        yield* listening(yield* client(live));
        yield* TestClock.adjust("6 seconds");
        const asked = live.asked("irn_subscribe").length;
        sleep(60_000);
        yield* TestClock.adjust("5 seconds");
        yield* until(() => live.asked("irn_subscribe").length === asked + 1);
        assert.strictEqual(live.dialed.length, 1);
        // in front again a little later: nothing was late, and the socket stays
        page.state = "visible";
        page.dispatch("visibilitychange");
        yield* settled;
        assert.strictEqual(live.dialed.length, 1);
        sleep(60_000);
        page.dispatch("visibilitychange");
        yield* until(() => live.dialed.length === 2);
      }),
    ),
  );

  it.effect("does not send a message whose time was over meanwhile", () =>
    drowsy((sleep) =>
      Effect.gen(function* () {
        const live = yield* LiveRelay.make;
        const relay = yield* client(live);
        yield* listening(relay, other);
        yield* TestClock.adjust("6 seconds");
        live.unanswered.add("irn_publish");
        // one went out, and the other found no relay
        const out = yield* Effect.forkChild(Effect.flip(relay.publish(message("out"))));
        yield* until(() => live.asked("irn_publish").length === 1);
        live.unreachable = true;
        live.drop();
        yield* until(() => live.sockets.size === 0);
        const never = yield* Effect.forkChild(Effect.flip(relay.publish(message("never"))));
        yield* settled;
        live.unanswered.clear();
        live.unreachable = false;
        sleep(3_600_000);
        yield* TestClock.adjust("5 seconds");
        yield* settled;
        assert.strictEqual(live.asked("irn_publish").length, 1);
        assert.strictEqual((yield* Fiber.join(out)).reason._tag, "Unconfirmed");
        assert.strictEqual((yield* Fiber.join(never)).reason._tag, "Unreachable");
      }),
    ),
  );

  it.effect("opens no socket in a page that is stopped, until it goes on", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const page = yield* Page.install;
      const relay = yield* client(live);
      yield* listening(relay);
      yield* TestClock.adjust("10 seconds");
      page.dispatch("freeze");
      yield* TestClock.adjust("10 seconds");
      yield* settled;
      assert.deepStrictEqual([live.dialed.length, live.sockets.size], [1, 0]);
      page.dispatch("resume");
      yield* until(() => live.sockets.size === 1);
    }),
  );

  it.effect("tries at once when it is awake, after a relay that refused it", () =>
    drowsy((sleep) =>
      Effect.gen(function* () {
        const page = yield* Page.install;
        const live = yield* LiveRelay.make;
        const relay = yield* client(live);
        live.refusal = "JWT validation error: JWT Token is not yet valid";
        yield* Effect.flip(listening(relay));
        live.refusal = undefined;
        sleep(3_600_000);
        page.dispatch("visibilitychange");
        yield* until(() => live.sockets.size === 1);
      }),
    ),
  );

  it.effect("tries at once when the network is back", () =>
    Effect.gen(function* () {
      const page = yield* Page.install;
      const live = yield* LiveRelay.make;
      live.unreachable = true;
      const relay = yield* client(live);
      const publishing = yield* Effect.forkChild(relay.publish(message("one")));
      for (let second = 0; second < 20; second++) {
        yield* TestClock.adjust("1 second");
        yield* settled;
      }
      live.unreachable = false;
      page.dispatch("online");
      yield* Fiber.join(publishing);
    }),
  );
});

describe("the state of the connection", () => {
  /** Every state a relay says, without the words of its errors. */
  const watching = (relay: Relay.Relay["Service"]) =>
    Effect.gen(function* () {
      const seen: Array<string | readonly [string, number, string]> = [];
      yield* relay.changes.pipe(
        Stream.runForEach((state) =>
          Effect.sync(
            () =>
              void seen.push(
                state._tag === "Away"
                  ? [
                      state._tag,
                      DateTime.toEpochMillis(state.since) - LiveRelay.START,
                      state.error.reason._tag,
                    ]
                  : state._tag,
              ),
          ),
        ),
        Effect.forkScoped,
      );
      yield* settled;
      return seen;
    });

  it.effect("says that it is lost, since when, and that it is back", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const relay = yield* client(live);
      const seen = yield* watching(relay);
      const page = yield* Scope.make();
      yield* listening(relay).pipe(Scope.provide(page));
      yield* TestClock.adjust("10 seconds");
      // one that is replaced at once was never away
      live.drop();
      yield* until(() => live.sockets.size === 0);
      yield* until(() => live.sockets.size === 1);
      yield* TestClock.adjust("10 seconds");
      yield* settled;
      assert.deepStrictEqual(seen.splice(0), [
        "Idle",
        "Connecting",
        "Connected",
        "Connecting",
        "Connected",
      ]);
      live.unreachable = true;
      live.drop();
      for (let second = 0; second < 30; second++) {
        yield* settled;
        yield* TestClock.adjust("1 second");
      }
      // many attempts failed since, and it is one time away
      assert.deepStrictEqual(seen.splice(0), ["Connecting", ["Away", 20_000, "Unreachable"]]);
      // who looks now is told at once
      assert.deepStrictEqual(yield* watching(relay), [["Away", 20_000, "Unreachable"]]);
      live.unreachable = false;
      yield* TestClock.adjust("5 seconds");
      yield* settled;
      yield* Scope.close(page, Exit.void);
      yield* TestClock.adjust("1 second");
      yield* settled;
      assert.deepStrictEqual(seen, ["Connected", "Idle"]);
    }),
  );

  it.effect("is `Away` as soon as the browser says that the network is gone", () =>
    Effect.gen(function* () {
      const page = yield* Page.install;
      const live = yield* LiveRelay.make;
      const relay = yield* client(live);
      yield* listening(relay);
      yield* TestClock.adjust("10 seconds");
      const seen = yield* watching(relay);
      live.unreachable = true;
      page.dispatch("offline");
      yield* settled;
      assert.deepStrictEqual(seen, ["Connected", "Connecting", ["Away", 10_000, "Unreachable"]]);
    }),
  );

  it.effect("is never `Connected` to a relay that refuses the program, and says why", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      live.refusal = "Project not found";
      const relay = yield* client(live);
      const seen = yield* watching(relay);
      yield* Effect.flip(listening(relay));
      yield* settled;
      assert.deepStrictEqual(seen, ["Idle", "Connecting", ["Away", 0, "ProjectId"]]);
    }),
  );

  it.effect("ends when the relay is closed, whichever it is, though it was never used", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const own = Relay.webSocket("wss://relay.example.com").pipe(
        Layer.provide([live.layer, Layer.succeed(KeyValueStore.KeyValueStore)(yield* store)]),
      );
      for (const [layer, first] of [
        [own, "Idle"],
        [Relay.acrossTabs(own), "Idle"],
        [Relay.memory, "Connected"],
      ] as const) {
        const page = yield* Scope.make();
        const { changes } = Context.get(yield* Layer.buildWithScope(layer, page), Relay.Relay);
        const seen = yield* Effect.forkChild(Stream.runCollect(changes));
        yield* settled;
        yield* Scope.close(page, Exit.void);
        assert.deepStrictEqual(yield* Fiber.join(seen), [{ _tag: first }]);
        // and so does one that is asked for later
        yield* Stream.runDrain(changes);
      }
    }),
  );
});

describe("a relay that refuses", () => {
  it.effect("the topics of a connection is asked for them again", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const relay = yield* client(live);
      const heard = yield* listening(relay);
      yield* listening(relay, other);
      yield* TestClock.adjust("10 seconds");
      live.saying.set("irn_batchSubscribe", { error: { code: -32000, message: "Busy" } });
      live.drop();
      yield* until(() => live.asked("irn_batchSubscribe").length === 1);
      yield* (yield* client(live)).publish(message("one"));
      yield* settled;
      assert.deepStrictEqual(heard, []);
      live.saying.clear();
      yield* TestClock.adjust("1 second");
      yield* until(() => heard.length === 1);
    }),
  );

  it.effect("with `false` has not taken the message", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      live.saying.set("irn_publish", { result: false });
      const error = yield* Effect.flip((yield* client(live)).publish(message("one")));
      assert.strictEqual(error.reason._tag, "Refused");
    }),
  );

  it.effect("is repeated with no character that a terminal obeys", () =>
    Effect.gen(function* () {
      const [said, shown] = [`${String.fromCharCode(27)}[2Jgone`, "⟨U+001B⟩[2Jgone"];
      const live = yield* LiveRelay.make;
      live.saying.set("irn_publish", { error: { code: -32000, message: said } });
      const relay = yield* client(live);
      const refused = yield* Effect.flip(relay.publish(message("one")));
      assert.include(refused.message, `refused irn_publish: ${shown}`);
      const other = yield* LiveRelay.make;
      other.refusal = said;
      const closed = yield* Effect.flip((yield* client(other)).publish(message("one")));
      assert.include(closed.message, `refused the project id: ${shown}`);
    }),
  );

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
          assert.strictEqual(error.reason._tag, reason);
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

  for (const isFirst of [true, false]) {
    it.effect(
      `a call that was given up says nothing of one that was made ${isFirst ? "after" : "before"} it`,
      () =>
        Effect.gen(function* () {
          const live = yield* LiveRelay.make;
          const relay = yield* client(live);
          yield* relay.publish(message("hello"));
          // the relay answers late, and does not say which call it refuses when it was the last one
          const answers: Array<() => void> = [];
          const [socket] = live.sockets;
          const say = socket!.say.bind(socket!);
          socket!.say = (frame) => {
            const isLost = !isFirst && "error" in frame;
            answers.push(() => say({ ...frame, ...(isLost ? { id: 0 } : {}) }));
          };
          const pay = Effect.forkChild(relay.publish(message("pay")));
          const before = isFirst ? undefined : yield* pay;
          yield* until(() => answers.length === (isFirst ? 0 : 1));
          live.saying.set("irn_publish", { error: { code: -32000, message: "Too many" } });
          const cancelled = yield* Effect.forkChild(relay.publish(message("one")));
          yield* until(() => answers.length === (isFirst ? 1 : 2));
          yield* Fiber.interrupt(cancelled);
          live.saying.clear();
          const paying = before ?? (yield* pay);
          yield* until(() => answers.length === 2);
          for (const answer of isFirst ? answers : answers.toReversed()) {
            answer();
            yield* settled;
          }
          yield* Fiber.join(paying);
        }),
    );
  }

  it.effect("an error of no call is of the one that waits, when it has the id 0", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const relay = yield* client(live);
      yield* relay.publish(message("hello"));
      live.unanswered.add("irn_publish");
      const paying = yield* Effect.forkChild(relay.publish(message("pay")));
      yield* until(() => live.asked("irn_publish").length === 2);
      const [socket] = live.sockets;
      const error = { code: -32000, message: "Too many" };
      socket!.say({ id: 1234, jsonrpc: "2.0", error });
      yield* settled;
      assert.isUndefined(paying.pollUnsafe());
      socket!.say({ id: 0, jsonrpc: "2.0", error });
      assert.strictEqual((yield* Effect.flip(Fiber.join(paying))).reason._tag, "Refused");
    }),
  );

  it.effect("a call says which one, and why", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const relay = yield* client(live);
      const short = yield* Effect.flip(relay.publish(message("one", { ttl: 1 })));
      assert.strictEqual(short.reason._tag, "Refused");
      assert.include(short.message, "refused irn_publish: Message: TtlTooShort");
      // one it could not read is answered with the id 0
      const unread = yield* Effect.flip(relay.publish(message("one", { tag: "?" as never })));
      assert.include(unread.message, "Failed to deserialize request");
      const long = yield* Effect.flip(relay.publish(message("a".repeat(399_001))));
      assert.include(long.message, "399001 characters once sealed, and 399000 at most");
      // shorter, and still too long for what is no request: the relay knows
      const answer = { tag: 1109 };
      const refused = yield* Effect.flip(relay.publish(message("a".repeat(106_497), answer)));
      assert.strictEqual(refused.reason._tag, "TooLong");
      assert.include(refused.message, "PayloadSizeLimitExceeded(106496)");
      yield* relay.publish(message("a".repeat(106_496), answer));
      yield* relay.publish(message("a".repeat(106_497), { tag: 1108 }));
    }),
  );

  it.effect("a third client on a topic is told what to do", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      yield* listening(yield* client(live));
      yield* listening(yield* client(live));
      const error = yield* Effect.flip((yield* client(live)).publish(message("one")));
      assert.strictEqual(error.reason._tag, "Refused");
      assert.include(error.message, "already has its two sides");
    }),
  );
});

describe("a message as a relay writes it", () => {
  it.effect(
    "is read without the numbers it writes in another way, and answered when it is none",
    () =>
      Effect.gen(function* () {
        const live = yield* LiveRelay.make;
        const relay = yield* client(live);
        const heard: Array<Relay.Incoming> = [];
        yield* relay.subscribe(topic, (incoming) => Effect.sync(() => void heard.push(incoming)));
        const [socket] = live.sockets;
        const give = (id: number, data: unknown) =>
          socket!.say({
            id,
            jsonrpc: "2.0",
            method: "irn_subscription",
            params: { id: "x", data },
          });
        give(1, { topic, message: "one", tag: "1108", publishedAt: null });
        give(2, { topic, message: 5, tag: 1108, publishedAt: 1 });
        give(3, null);
        // of a topic nobody listens to: it is left for who comes back
        give(4, { topic: other, message: "four", tag: 1108, publishedAt: 1 });
        give(5, { topic, message: "five", tag: 1108, publishedAt: 1 });
        yield* until(() => heard.length === 2);
        yield* settled;
        assert.deepStrictEqual(heard, [
          { topic, message: "one", tag: 0, publishedAt: 0 },
          { topic, message: "five", tag: 1108, publishedAt: 1 },
        ]);
        const answers = live.frames.flatMap(({ id, result }) => (result === true ? [id] : []));
        assert.sameMembers(answers, [1, 2, 3, 5]);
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
      assert.lengthOf(yield* Effect.orDie(kept.keys), 1);
    }),
  );

  // React Native has no Web Locks, and neither has a page over plain http.
  it.effect("is one for two calls that come together, whatever time the store takes", () =>
    Effect.gen(function* () {
      yield* Page.unlocked;
      const live = yield* LiveRelay.make;
      const memory = yield* store;
      const kept: KeyValueStore.KeyValueStore = {
        ...memory,
        get: (name) => Effect.delay(memory.get(name), "5 millis"),
        // as most stores, it is slower to write than to read
        set: (name, value) => Effect.delay(memory.set(name, value), "50 millis"),
      };
      const relay = yield* client(live, { store: kept });
      const one = yield* Effect.forkChild(relay.id);
      yield* TestClock.adjust("20 millis");
      const two = yield* Effect.forkChild(relay.id);
      yield* TestClock.adjust("1 second");
      const id = yield* Fiber.join(one);
      assert.strictEqual(yield* Fiber.join(two), id);
      // and it is the one that is kept
      assert.strictEqual(yield* (yield* client(live, { store: memory })).id, id);
    }),
  );

  it.effect("is another one at each relay, and the same however one relay is written", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const kept = yield* store;
      const idAt = (url: string | URL | Redacted.Redacted<string>) =>
        Effect.flatMap(client(live, { store: kept, url }), ({ id }) => id);
      const id = yield* idAt("wss://relay.example.com");
      assert.notStrictEqual(yield* idAt("wss://relay.example.org"), id);
      assert.notStrictEqual(yield* idAt("wss://relay.example.com:8443"), id);
      for (const same of [
        new URL("wss://relay.example.com:443/"),
        "wss://relay.example.com/v1?key=one",
        // a key that is changed for another one ends no session
        Redacted.make("wss://user:secret@relay.example.com/secret?key=two"),
      ]) {
        assert.strictEqual(yield* idAt(same), id);
      }
      const reown = yield* Layer.build(
        Relay.reown({ projectId: "abc" }).pipe(
          Layer.provide([live.layer, Layer.succeed(KeyValueStore.KeyValueStore)(kept)]),
        ),
      );
      assert.notStrictEqual(yield* Context.get(reown, Relay.Relay).id, id);
      const names = yield* Effect.orDie(kept.keys);
      assert.lengthOf(names, 4);
      // where it was before there was a name for each: the sessions on Reown's relay go on
      assert.include(names, "walletconnect/relay");
      // a store says the name of what it could not keep, and a URL may be a secret
      assert.notMatch(names.join(), /example|secret|one|two/);
    }),
  );

  it.effect("that cannot be kept fails what needs it with `Storage`", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const memory = yield* store;
      let broken = true;
      const kept: KeyValueStore.KeyValueStore = {
        ...memory,
        get: (name) =>
          Effect.suspend(() =>
            broken
              ? Effect.fail(new KeyValueStore.KeyValueStoreError({ method: "get", message: "no" }))
              : memory.get(name),
          ),
      };
      const relay = yield* client(live, { store: kept });
      assert.strictEqual((yield* Effect.flip(relay.id)).reason._tag, "Storage");
      const publishing = yield* Effect.forkChild(Effect.flip(relay.publish(message("one"))));
      yield* settled;
      yield* TestClock.adjust("30 seconds");
      assert.strictEqual((yield* Fiber.join(publishing)).reason._tag, "Storage");
      assert.strictEqual(live.dialed.length, 0);
      // it is asked again once the store works, with the clock set back in the meantime
      broken = false;
      yield* TestClock.setTime(0);
      yield* relay.id;
    }),
  );
});

describe("a URL", () => {
  it.effect("that is none, or that a socket cannot open, is said", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      // with no scheme, and it may hold a key
      const url = "relay.example.com/marker";
      const relay = yield* client(live, { url, requestTimeout: "2 seconds" });
      const publishing = yield* Effect.forkChild(Effect.flip(relay.publish(message("one"))));
      yield* settled;
      yield* TestClock.adjust("2 seconds");
      const error = yield* Fiber.join(publishing);
      assert.strictEqual(error.reason._tag, "Unreachable");
      assert.include(error.message, "this is not a URL");
      assert.notInclude(error.message, "marker");
    }),
  );

  it.effect("that is secret is in no failure", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      live.unreachable = true;
      const url = Redacted.make("wss://marker.example.com/marker?key=marker");
      const relay = yield* client(live, { url, requestTimeout: "2 seconds" });
      const publishing = yield* Effect.forkChild(Effect.flip(relay.publish(message("one"))));
      yield* settled;
      yield* TestClock.adjust("2 seconds");
      const error = yield* Fiber.join(publishing);
      assert.notInclude(`${error.message}${JSON.stringify(error)}`, "marker");
      assert.include(error.message, "The relay <redacted> cannot be reached");
    }),
  );

  it.effect(
    "that is secret is not repeated after a relay that says it, however it is written",
    () =>
      Effect.gen(function* () {
        const live = yield* LiveRelay.make;
        // a sign of percent with no digits after it is good in a path, and decodes to nothing
        live.refusal = (url) => `Project not found at ${url.pathname}`;
        const url = Redacted.make("wss://relay.example.com/100%marker");
        const error = yield* Effect.flip((yield* client(live, { url })).publish(message("one")));
        assert.strictEqual(error.reason._tag, "ProjectId");
        assert.include(error.message, "Project not found at <redacted>");
      }),
  );
});
