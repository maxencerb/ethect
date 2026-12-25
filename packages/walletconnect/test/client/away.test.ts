/**
 * A payment, and everything between an app and a phone that may be away while it is made. What a
 * person is told is never "ask again" when the wallet may have it.
 */
import { assert, describe, it } from "@effect/vitest";
import { Context, Effect, Exit, Fiber, Layer, Scope } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import type { WalletConnect } from "../../src/index.ts";
import { Relay } from "../../src/relay.ts";
import { chains, start, store } from "../harness/app.ts";
import { requested } from "../harness/ask.ts";
import { drowsy } from "../harness/clock.ts";
import * as LiveRelay from "../harness/liveRelay.ts";
import * as Phone from "../harness/phone.ts";
import { alice, approving, bob, scan } from "../harness/wallet.ts";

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
const pairedOn = Effect.fnUntraced(function* (chainIds: ReadonlyArray<number>) {
  const live = yield* LiveRelay.make;
  const kept = yield* store;
  const page = yield* Scope.fork(yield* Effect.scope);
  const relay = yield* Scope.provide(relayOf(live, kept), page);
  const service = yield* Scope.provide(start(relay, kept), page);
  const phone = yield* relayOf(live, yield* store);
  const { approval, uri } = yield* service.connect();
  const wallet = yield* (yield* scan(phone, uri)).approve({ namespaces: approving(chainIds) });
  const session = yield* approval;
  yield* Effect.orDie(wallet.settled);
  yield* TestClock.adjust("6 seconds");
  yield* settled;
  const requests = () =>
    live
      .asked("irn_publish")
      .filter(({ params }) => params.tag === 1108)
      .map(({ params }) => params.message as string);
  return {
    id: yield* relay.id,
    live,
    session,
    wallet,
    requests,
    close: Scope.close(page, Exit.void),
    /** The page is opened again: the session of the visit before. */
    reopen: Effect.gen(function* () {
      const [again] = yield* (yield* start(yield* relayOf(live, kept), kept)).sessions;
      return again!;
    }),
  };
});
const paired = pairedOn([1]);

/** Lets the clock go on until something is there, for half a minute at most. */
const soon = (isThere: () => boolean) =>
  Effect.gen(function* () {
    for (let second = 0; second < 30 && !isThere(); second++) {
      yield* TestClock.adjust("1 second");
      yield* settled;
    }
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

  it.effect("is not sent on a session the wallet closed while the page was closed", () =>
    Effect.gen(function* () {
      const { close, reopen, requests, wallet } = yield* paired;
      yield* close;
      yield* wallet.end;
      yield* settled;
      const session = yield* reopen;
      const failing = yield* Effect.forkChild(Effect.flip(requested(session, paying)));
      yield* settled;
      yield* TestClock.adjust("1 second");
      const error = yield* Fiber.join(failing);
      assert.deepInclude(error, {
        code: 4900,
        data: { _tag: "WalletConnectError", reason: { _tag: "Ended" }, sent: false },
      });
      assert.deepStrictEqual(requests(), []);
    }),
  );

  it.effect("is not sent on a session the wallet closed while the app had no network", () =>
    Effect.gen(function* () {
      const { id, live, requests, session, wallet } = yield* paired;
      live.lose(id);
      yield* wallet.end;
      yield* settled;
      const failing = yield* Effect.forkChild(Effect.flip(requested(session, paying)));
      yield* settled;
      live.away.clear();
      yield* soon(() => failing.pollUnsafe() !== undefined);
      const error = yield* Fiber.join(failing);
      assert.deepInclude(error, { code: 4900 });
      assert.deepInclude(error.data as object, { reason: { _tag: "Ended" }, sent: false });
      assert.deepStrictEqual(requests(), []);
    }),
  );
});

describe("a wallet that moved to another chain while the app was away", () => {
  const chainOf = (session: WalletConnect.Session) =>
    Effect.orDie(requested(session, { method: "eth_chainId" }));
  const typed = '{"domain":{},"types":{},"primaryType":"Mail","message":{}}';
  const asks = [
    paying,
    { method: "personal_sign", params: ["0x00", alice] },
    { method: "eth_signTypedData_v4", params: [alice, typed] },
    { method: "wallet_sendCalls", params: [{ version: "2.0.0", from: alice, calls: [] }] },
  ];

  /** Where the phone is asked, by an app that was told chain 1 just before it asked. */
  const askedOn = (
    { wallet }: Effect.Success<typeof paired>,
    session: WalletConnect.Session,
    request: (typeof asks)[number],
    back: () => void = () => {},
  ) =>
    Effect.gen(function* () {
      assert.strictEqual(yield* chainOf(session), "0x1");
      yield* Effect.forkChild(Effect.exit(requested(session, request)), {
        startImmediately: true,
      });
      yield* settled;
      back();
      const next = yield* Effect.forkChild(wallet.next, { startImmediately: true });
      yield* soon(() => next.pollUnsafe() !== undefined);
      const { chainId, method } = yield* Fiber.join(next);
      assert.strictEqual(method, request.method);
      // the move is known by now, and is for the next request
      assert.strictEqual(yield* chainOf(session), "0x2105");
      return chainId;
    });

  for (const request of asks) {
    it.effect(`is asked ${request.method} on the chain the app was told, after an absence`, () =>
      Effect.gen(function* () {
        const all = yield* pairedOn([1, 8453]);
        all.live.lose(all.id);
        yield* all.wallet.event("chainChanged", 8453, "eip155:8453");
        yield* settled;
        const chain = yield* askedOn(all, all.session, request, () => all.live.away.clear());
        assert.strictEqual(chain, "eip155:1");
      }),
    );

    it.effect(`is asked ${request.method} on it too, by a page that was closed`, () =>
      Effect.gen(function* () {
        const all = yield* pairedOn([1, 8453]);
        yield* all.close;
        yield* all.wallet.event("chainChanged", 8453, "eip155:8453");
        yield* settled;
        assert.strictEqual(yield* askedOn(all, yield* all.reopen, request), "eip155:1");
      }),
    );

    it.effect(`is not asked ${request.method} when it approves that chain no more`, () =>
      Effect.gen(function* () {
        const { close, reopen, requests, wallet } = yield* pairedOn([1, 8453]);
        yield* close;
        yield* Effect.forkChild(
          Effect.exit(wallet.ask("wc_sessionUpdate", { namespaces: approving([8453]) })),
        );
        yield* settled;
        const session = yield* reopen;
        assert.strictEqual(yield* chainOf(session), "0x1");
        const failing = yield* Effect.forkChild(Effect.flip(requested(session, request)), {
          startImmediately: true,
        });
        yield* soon(() => failing.pollUnsafe() !== undefined || requests().length > 0);
        assert.deepStrictEqual(requests(), []);
        const error = yield* Fiber.join(failing);
        assert.strictEqual(error.code, 4200);
        assert.include(error.message, `did not approve ${request.method} on chain 1`);
      }),
    );
  }

  it.effect("shows a payment that names no chain on the one the app was told", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const kept = yield* store;
      const relay = yield* relayOf(live, kept);
      const service = yield* start(relay, kept);
      const phone = yield* Phone.open(yield* relayOf(live, yield* store), yield* store);
      const { approval, uri } = yield* service.connect();
      yield* phone.pair(uri);
      const proposal = yield* Phone.next(phone.proposals);
      const theirs = yield* proposal.approve({ chains, accounts: [Phone.alice] });
      const session = yield* approval;
      yield* TestClock.adjust("6 seconds");
      yield* settled;
      live.lose(yield* relay.id);
      yield* theirs.emit({ name: "chainChanged", data: 8453, chainId: 8453 });
      yield* settled;
      assert.strictEqual(yield* chainOf(session), "0x1");
      const payment = {
        method: "eth_sendTransaction",
        params: [{ from: alice, to: bob, value: "0x1" }],
      };
      yield* Effect.forkChild(Effect.exit(requested(session, payment)), { startImmediately: true });
      yield* settled;
      live.away.clear();
      const shown = yield* Effect.forkChild(Phone.next(phone.requests), { startImmediately: true });
      yield* soon(() => shown.pollUnsafe() !== undefined);
      const { ask, chainId } = yield* Fiber.join(shown);
      assert.strictEqual(ask._tag, "Transaction");
      assert.strictEqual(chainId, 1);
    }),
  );
});
