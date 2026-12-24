/**
 * A payment, and everything between an app and a phone that may be away while it is made. What a
 * person is told is never "ask again" when the wallet may have it.
 */
import { assert, describe, it } from "@effect/vitest";
import { Context, Effect, Fiber, Layer } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { Relay } from "../../src/relay.ts";
import { start, store } from "../harness/app.ts";
import { requested } from "../harness/ask.ts";
import { drowsy } from "../harness/clock.ts";
import * as LiveRelay from "../harness/liveRelay.ts";
import { alice, approving, scan } from "../harness/wallet.ts";

const paying = { method: "eth_sendTransaction", params: [{ from: alice, value: "0x1" }] };

/** Lets everything that waits for no clock happen. */
const settled = Effect.forEach(Array.from({ length: 100 }), () => Effect.yieldNow, {
  discard: true,
});

const relayOf = (live: LiveRelay.LiveRelay, kept: KeyValueStore.KeyValueStore) =>
  Effect.map(
    Layer.build(
      Relay.webSocket({ url: "wss://relay.example.com" }).pipe(
        Layer.provide([live.layer, Layer.succeed(KeyValueStore.KeyValueStore)(kept)]),
      ),
    ),
    (context) => Context.get(context, Relay.Relay),
  );

/** An app and a phone, each with a socket of its own to the relay, and a session between them. */
const paired = Effect.gen(function* () {
  const live = yield* LiveRelay.make;
  const kept = yield* store;
  const relay = yield* relayOf(live, kept);
  const service = yield* start(relay, kept);
  const phone = yield* relayOf(live, yield* store);
  const { approval, uri } = yield* service.connect();
  const wallet = yield* (yield* scan(phone, uri)).approve({ namespaces: approving([1]) });
  const session = yield* approval;
  yield* Effect.orDie(wallet.settled);
  yield* TestClock.adjust("6 seconds");
  yield* settled;
  const requests = () =>
    live
      .asked("irn_publish")
      .filter(({ params }) => params.tag === 1108)
      .map(({ params }) => params.message as string);
  return { id: yield* relay.id, live, session, wallet, requests };
});

describe("a payment", () => {
  it.effect("is answered though the relay never said that it had it, and is made once", () =>
    Effect.gen(function* () {
      const { live, requests, session, wallet } = yield* paired;
      live.unanswered.add("irn_publish");
      const sending = yield* Effect.forkChild(requested(session, paying));
      const asked = yield* wallet.next;
      // the socket is lost with the acknowledgement, more than once
      for (let round = 0; round < 12; round++) {
        yield* TestClock.adjust("5 seconds");
        yield* settled;
      }
      assert.isUndefined(sending.pollUnsafe());
      assert.isAbove(requests().length, 1);
      assert.strictEqual(new Set(requests()).size, 1);
      live.unanswered.clear();
      yield* asked.succeed("0xabc");
      assert.strictEqual(yield* Effect.orDie(Fiber.join(sending)), "0xabc");
    }),
  );

  it.effect("that was made while the app had no network is read before anything is said", () =>
    Effect.gen(function* () {
      const { id, live, session, wallet } = yield* paired;
      const sending = yield* Effect.forkChild(requested(session, paying));
      const asked = yield* wallet.next;
      yield* settled;
      live.lose(id);
      yield* TestClock.adjust("10 minutes");
      yield* asked.succeed("0xabc");
      // the 15 minutes are over, and the relay cannot be asked yet
      yield* TestClock.adjust("6 minutes");
      yield* settled;
      assert.isUndefined(sending.pollUnsafe());
      live.away.clear();
      for (let second = 0; second < 90 && sending.pollUnsafe() === undefined; second++) {
        yield* TestClock.adjust("1 second");
        yield* settled;
      }
      assert.strictEqual(yield* Effect.orDie(Fiber.join(sending)), "0xabc");
    }),
  );

  it.effect("that was made while the machine slept is read as soon as it is awake", () =>
    drowsy((sleep) =>
      Effect.gen(function* () {
        const { id, live, session, wallet } = yield* paired;
        const sending = yield* Effect.forkChild(requested(session, paying));
        const asked = yield* wallet.next;
        yield* settled;
        live.lose(id);
        yield* asked.succeed("0xabc");
        yield* settled;
        sleep(10 * 60_000);
        live.away.clear();
        yield* TestClock.adjust("5 seconds");
        yield* settled;
        assert.isDefined(sending.pollUnsafe());
        assert.strictEqual(yield* Effect.orDie(Fiber.join(sending)), "0xabc");
      }),
    ),
  );

  it.effect("that no socket took was not made, and is said so", () =>
    Effect.gen(function* () {
      const { live, requests, session } = yield* paired;
      live.unreachable = true;
      live.drop();
      yield* settled;
      const failing = yield* Effect.forkChild(Effect.flip(requested(session, paying)));
      for (let round = 0; round < 6; round++) {
        yield* settled;
        yield* TestClock.adjust("5 seconds");
      }
      const error = yield* Fiber.join(failing);
      assert.strictEqual(error.code, 4900);
      assert.deepStrictEqual(error.data, {
        _tag: "RelayError",
        reason: { _tag: "Unreachable" },
        sent: false,
      });
      assert.include(error.message, "Nothing was sent");
      live.unreachable = false;
      yield* TestClock.adjust("1 minute");
      yield* settled;
      assert.deepStrictEqual(requests(), []);
    }),
  );

  it.effect("nobody answers ends once, and long after the network is gone for good", () =>
    Effect.gen(function* () {
      const { live, session, wallet } = yield* paired;
      const failing = yield* Effect.forkChild(Effect.flip(requested(session, paying)));
      yield* wallet.next;
      yield* settled;
      live.unreachable = true;
      live.drop();
      yield* TestClock.adjust("20 minutes");
      yield* settled;
      assert.isUndefined(failing.pollUnsafe());
      yield* TestClock.adjust("11 minutes");
      const error = yield* Fiber.join(failing);
      assert.include(error.message, "did not answer eth_sendTransaction in 15 minutes");
      assert.include(error.message, "The wallet may have it: look in it first");
    }),
  );
});
