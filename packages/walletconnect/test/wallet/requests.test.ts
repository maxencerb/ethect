/**
 * What an app asks, from its arrival to its answer. The rule under test: nothing is done twice, and
 * nobody is told that nothing was done when it may have been.
 */
import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Latch, Stream } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { RelayError } from "../../src/relay/errors.ts";
import type { Relay } from "../../src/relay.ts";
import { Wallet } from "../../src/wallet.ts";
import * as App from "../harness/app.ts";
import * as Dapp from "../harness/dapp.ts";
import * as Phone from "../harness/phone.ts";

const { alice, bob } = Phone;
const sign = ["0x4869", alice];

/** The states of the requests a store holds. */
const statesIn = (store: KeyValueStore.KeyValueStore) =>
  Effect.gen(function* () {
    const names = (yield* store.keys).filter((key) => key.includes("/request/"));
    const texts = yield* Effect.forEach(names, (name) => store.get(name));
    return texts.map((text) => {
      const { answer, params, state } = JSON.parse(text!) as { [key: string]: unknown };
      return { state, params, answered: answer !== undefined };
    });
  });

/** What work a test counts. */
const counted = () => {
  let times = 0;
  return { times: () => times, work: Effect.sync(() => `0x0${++times}`) };
};

/** A relay that a test cuts off. */
const cut = () => {
  const line = {
    away: false,
    of: (relay: Relay.Relay["Service"]): Relay.Relay["Service"] => ({
      ...relay,
      publish: (message) =>
        Effect.suspend(() =>
          line.away
            ? Effect.fail(new RelayError({ reason: "Unreachable", message: "away" }))
            : relay.publish(message),
        ),
    }),
  };
  return line;
};

/** Real time for the timers and the locks of the platform, which the clock of a test does not move. */
const settled = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 20)));

describe("a request", () => {
  it.effect("is shown as it is, answered, and gone", () =>
    Effect.gen(function* () {
      const { app, session, store, wallet } = yield* Phone.reached();
      const asking = yield* app.ask("personal_sign", sign, { chainId: "eip155:8453", expiry: 700 });
      const request = yield* Phone.next(wallet.requests);
      assert.strictEqual(request.session, session);
      assert.strictEqual(request.chainId, 8453);
      assert.strictEqual(request.method, "personal_sign");
      assert.deepStrictEqual(request.params, sign);
      assert.strictEqual(request.expiresAt.epochMilliseconds, 700_000);
      assert.deepStrictEqual(yield* statesIn(store), [
        { state: "waiting", params: sign, answered: false },
      ]);
      yield* request.answerWith(Effect.succeed("0x01"));
      yield* request.over;
      assert.strictEqual(yield* asking, "0x01");
      // known until its time is over, with nothing of what it asked
      assert.deepStrictEqual(yield* statesIn(store), [
        { state: "done", params: null, answered: false },
      ]);
      yield* TestClock.adjust("761 seconds");
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(yield* statesIn(store), []);
    }),
  );

  it.effect("that is refused, by the person or by the work, says why", () =>
    Effect.gen(function* () {
      const { app, wallet } = yield* Phone.reached();
      const no = yield* app.ask("personal_sign", sign);
      yield* Effect.flatMap(Phone.next(wallet.requests), ({ reject }) => reject);
      assert.strictEqual((yield* Effect.flip(no)).code, 4001);
      const own = yield* app.ask("personal_sign", sign);
      const refusal = new Wallet.Refusal({ code: 4100, message: "Not today", data: { until: 9 } });
      yield* Effect.flatMap(Phone.next(wallet.requests), ({ answerWith }) => answerWith(refusal));
      const { code, data, message } = yield* Effect.flip(own);
      assert.deepStrictEqual(
        { code, message, data },
        {
          code: 4100,
          message: "Not today",
          data: { until: 9 },
        },
      );
    }),
  );

  it.effect("is done once, though the app or the relay sends it twice", () =>
    Effect.gen(function* () {
      const { app, relay, wallet } = yield* Phone.reached();
      const { times, work } = counted();
      const first = yield* app.ask("eth_sendTransaction", [{ to: bob }], { id: 77 });
      yield* app.ask("eth_sendTransaction", [{ to: bob }], { id: 77 });
      const seen: Array<Wallet.Request> = [];
      yield* Stream.runForEach(wallet.requests, (request) =>
        Effect.andThen(
          Effect.sync(() => seen.push(request)),
          request.answerWith(work),
        ),
      ).pipe(Effect.forkScoped);
      yield* first;
      // after it was answered as well
      yield* app.ask("eth_sendTransaction", [{ to: bob }], { id: 77 });
      const last = yield* app.ask("personal_sign", sign);
      yield* last;
      assert.deepStrictEqual(
        seen.map(({ method }) => method),
        ["eth_sendTransaction", "personal_sign"],
      );
      assert.strictEqual(times(), 2);
      assert.isNotEmpty(relay);
    }),
  );

  it.effect("has the first answer, whoever gives a second one", () =>
    Effect.gen(function* () {
      const { app, wallet } = yield* Phone.reached();
      const { times, work } = counted();
      const asking = yield* app.ask("personal_sign", sign);
      const request = yield* Phone.next(wallet.requests);
      const gate = yield* Deferred.make<void>();
      const answering = yield* Effect.forkChild(
        request.answerWith(Effect.andThen(Deferred.await(gate), work)),
        { startImmediately: true },
      );
      yield* request.reject;
      yield* request.answerWith(work);
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(answering);
      yield* request.answerWith(work);
      assert.strictEqual(yield* asking, "0x01");
      assert.strictEqual(times(), 1);
    }),
  );

  it.effect("waits with the others, the first one first, and each reader has them all", () =>
    Effect.gen(function* () {
      const { app, wallet } = yield* Phone.reached();
      for (const id of [1, 2, 3])
        yield* app.ask("personal_sign", [Dapp.hexOf(`${id}`), alice], { id });
      const read = (count: number) =>
        Stream.runCollect(Stream.take(wallet.requests, count)).pipe(
          Effect.map((all) => all.map(({ ask }) => ("text" in ask ? ask.text : undefined))),
        );
      assert.deepStrictEqual(yield* read(3), ["1", "2", "3"]);
      yield* Effect.flatMap(Phone.next(wallet.requests), ({ reject }) => reject);
      assert.deepStrictEqual(yield* read(2), ["2", "3"]);
    }),
  );

  it.effect("that is over while the person looks at another one is not shown", () =>
    Effect.gen(function* () {
      const { app, wallet } = yield* Phone.reached();
      yield* app.ask("personal_sign", sign, { id: 1 });
      yield* app.ask("personal_sign", sign, { id: 2, expiry: 60 });
      yield* app.ask("personal_sign", sign, { id: 3 });
      const seen: Array<Wallet.Request> = [];
      const looking = Latch.makeUnsafe(false);
      yield* Stream.runForEach(wallet.requests, (request) =>
        Effect.andThen(
          Effect.sync(() => seen.push(request)),
          looking.await,
        ),
      ).pipe(Effect.forkScoped);
      yield* TestClock.adjust("1 minute");
      yield* looking.open;
      yield* TestClock.adjust("1 second");
      yield* settled;
      assert.lengthOf(seen, 2);
    }),
  );
});

describe("a request that is out of bounds", () => {
  it.effect("is refused before anybody sees it", () =>
    Effect.gen(function* () {
      const { app, store, wallet } = yield* Phone.reached(
        { accounts: [alice] },
        Dapp.wishing([1, 8453], ["personal_sign", "eth_sendTransaction", "eth_sign"]),
      );
      const cases: ReadonlyArray<
        readonly [code: number, method: string, params: unknown, options?: object]
      > = [
        // a chain, an account and a method the session does not have
        [4100, "personal_sign", sign, { chainId: "eip155:10" }],
        [4100, "personal_sign", sign, { chainId: "solana:1" }],
        [4100, "personal_sign", ["0x4869", bob]],
        [4100, "eth_sendTransaction", [{ from: bob, to: alice }]],
        [4100, "wallet_sendCalls", [{ calls: [{ to: bob }] }]],
        [4200, "eth_sign", [alice, `0x${"11".repeat(32)}`]],
        [4200, "eth_sendRawTransaction", ["0x"]],
        // what cannot be read
        [-32602, "eth_sendTransaction", [{ to: "0x12" }]],
        // what is late
        [8000, "personal_sign", sign, { expiry: 0 }],
      ];
      for (const [code, method, params, options] of cases) {
        const asking = yield* app.ask(method, params, options);
        assert.strictEqual((yield* Effect.flip(asking)).code, code, method);
      }
      assert.deepStrictEqual(yield* statesIn(store), []);
      yield* app.ask("personal_sign", sign);
      assert.strictEqual((yield* Phone.next(wallet.requests)).method, "personal_sign");
    }),
  );

  it.effect("is refused when 20 of the app wait already", () =>
    Effect.gen(function* () {
      const { app, wallet } = yield* Phone.reached();
      for (let id = 1; id <= 20; id++) yield* app.ask("personal_sign", sign, { id });
      const more = yield* app.ask("personal_sign", sign);
      assert.strictEqual((yield* Effect.flip(more)).code, -32005);
      yield* Effect.flatMap(Phone.next(wallet.requests), ({ reject }) => reject);
      yield* app.ask("personal_sign", sign, { id: 50 });
      const all = yield* Stream.runCollect(Stream.take(wallet.requests, 20));
      assert.lengthOf(all, 20);
    }),
  );

  it.effect("is not a batch that waits already: a person would pay it twice", () =>
    Effect.gen(function* () {
      const { app, wallet } = yield* Phone.reached();
      const batch = [{ id: "one", calls: [{ to: bob }] }];
      yield* app.ask("wallet_sendCalls", batch);
      const again = yield* app.ask("wallet_sendCalls", batch);
      assert.strictEqual((yield* Effect.flip(again)).code, 5720);
      yield* app.ask("wallet_sendCalls", [{ id: "two", calls: [{ to: bob }] }]);
      assert.lengthOf(yield* Stream.runCollect(Stream.take(wallet.requests, 2)), 2);
    }),
  );

  it.effect("is left out when its id is one no answer would find", () =>
    Effect.gen(function* () {
      const { app, wallet } = yield* Phone.reached();
      yield* app.ask("personal_sign", sign, { id: 2 ** 60 });
      yield* app.ask("personal_sign", [Dapp.hexOf("next"), alice]);
      const { ask } = yield* Phone.next(wallet.requests);
      assert.propertyVal(ask, "text", "next");
    }),
  );
});

describe("a yes that comes late", () => {
  it.effect("does nothing once the time is over: the app may have asked again", () =>
    Effect.gen(function* () {
      const { app, store, wallet } = yield* Phone.reached();
      const { times, work } = counted();
      yield* app.ask("personal_sign", sign);
      const request = yield* Phone.next(wallet.requests);
      yield* TestClock.adjust("15 minutes");
      yield* request.over;
      yield* request.answerWith(work);
      assert.strictEqual(times(), 0);
      yield* TestClock.adjust("1 minute");
      assert.deepStrictEqual(yield* statesIn(store), []);
    }),
  );

  it.effect("does nothing once the session is over", () =>
    Effect.gen(function* () {
      const { app, session, store, wallet } = yield* Phone.reached();
      const { times, work } = counted();
      yield* app.ask("personal_sign", sign);
      const request = yield* Phone.next(wallet.requests);
      yield* session.disconnect;
      yield* request.over;
      yield* request.answerWith(work);
      assert.strictEqual(times(), 0);
      assert.deepStrictEqual(yield* statesIn(store), []);
    }),
  );

  it.effect("is refused when the session no longer allows it", () =>
    Effect.gen(function* () {
      const { app, session, wallet } = yield* Phone.reached();
      const { times, work } = counted();
      const asking = yield* app.ask("personal_sign", sign);
      const request = yield* Phone.next(wallet.requests);
      yield* session.update({ chains: App.chains, accounts: [bob] });
      yield* request.answerWith(work);
      assert.strictEqual(times(), 0);
      assert.strictEqual((yield* Effect.flip(asking)).code, 4100);
    }),
  );

  it.effect("that takes longer than the request is good for is told all the same", () =>
    Effect.gen(function* () {
      const { app, wallet } = yield* Phone.reached();
      const answered: Array<unknown> = [];
      yield* app.ask("eth_sendTransaction", [{ to: bob }], { id: 7, expiry: 60 });
      const request = yield* Phone.next(wallet.requests);
      const answering = yield* Effect.forkChild(
        request.answerWith(Effect.as(Effect.sleep("90 seconds"), "0x01")),
      );
      yield* Effect.forkScoped(
        Effect.tap(
          request.over,
          Effect.sync(() => answered.push("over")),
        ),
      );
      yield* TestClock.adjust("61 seconds");
      assert.deepStrictEqual(answered, []);
      yield* TestClock.adjust("40 seconds");
      yield* Fiber.join(answering);
    }),
  );
});

describe("a wallet that stops", () => {
  it.effect("before the person answered has the request again", () =>
    Effect.gen(function* () {
      const { app, close, relay, store, wallet } = yield* Phone.reached();
      const asking = yield* app.ask("personal_sign", sign, { id: 2 });
      yield* app.ask("personal_sign", [Dapp.hexOf("later"), alice], { id: 1 });
      yield* Stream.runDrain(Stream.take(wallet.requests, 2));
      yield* close;
      const again = yield* Phone.open(relay, store);
      const request = yield* Phone.next(again.requests);
      assert.propertyVal(request.ask, "text", "Hi");
      yield* request.answerWith(Effect.succeed("0x01"));
      assert.strictEqual(yield* asking, "0x01");
      assert.propertyVal((yield* Phone.next(again.requests)).ask, "text", "later");
    }),
  );

  it.effect("in the middle never does it again, and does not say that it was refused", () =>
    Effect.gen(function* () {
      const line = cut();
      const { app, close, relay, store, wallet } = yield* Phone.reached({}, undefined, line.of);
      const { times, work } = counted();
      const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      const request = yield* Phone.next(wallet.requests);
      // killed as it sends: what a process that is gone leaves in its store
      const left = yield* Deferred.make<KeyValueStore.KeyValueStore>();
      const answering = yield* Effect.forkScoped(
        request.answerWith(
          Effect.gen(function* () {
            yield* work;
            yield* Deferred.succeed(left, yield* copyOf(store));
            return yield* Effect.never;
          }),
        ),
      );
      const kept = yield* Deferred.await(left);
      assert.deepStrictEqual(
        (yield* statesIn(kept)).map(({ state }) => state),
        ["begun"],
      );
      // it says nothing more, and lets go of its locks
      line.away = true;
      yield* close;
      const ending = yield* Effect.forkChild(Fiber.interrupt(answering));
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(ending);
      line.away = false;

      const again = yield* Phone.open(relay, kept);
      const { code, message } = yield* Effect.flip(asking);
      assert.strictEqual(code, -32603);
      assert.include(message, "It may have signed and sent it: look in the wallet");
      const waiting = yield* Effect.forkChild(Phone.next(again.requests));
      yield* settled;
      assert.isUndefined(waiting.pollUnsafe());
      assert.strictEqual(times(), 1);
    }),
  );

  it.effect("before the relay had the answer gives it at its next start", () =>
    Effect.gen(function* () {
      const line = cut();
      const { app, close, relay, store, wallet } = yield* Phone.reached({}, undefined, line.of);
      const { times, work } = counted();
      const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      const request = yield* Phone.next(wallet.requests);
      line.away = true;
      const answering = yield* Effect.forkChild(request.answerWith(work));
      // whoever answered does not wait for the network
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(answering);
      assert.deepStrictEqual(yield* statesIn(store), [
        { state: "done", params: null, answered: true },
      ]);
      yield* close;
      line.away = false;
      yield* Phone.open(relay, store);
      assert.strictEqual(yield* asking, "0x01");
      assert.strictEqual(times(), 1);
    }),
  );

  it.effect(
    "and is given its messages again by the relay, does nothing with those it answered",
    () =>
      Effect.gen(function* () {
        const { app, close, relay, store, wallet } = yield* Phone.reached();
        const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
        yield* Effect.flatMap(Phone.next(wallet.requests), ({ answerWith }) =>
          answerWith(Effect.succeed("0x01")),
        );
        yield* asking;
        yield* close;
        // the relay of a test keeps all it was given, and hands it over again
        const again = yield* Phone.open(relay, store);
        const waiting = yield* Effect.forkChild(Phone.next(again.requests));
        yield* settled;
        assert.isUndefined(waiting.pollUnsafe());
      }),
  );
});

/** A store with what another one holds now. */
const copyOf = (store: KeyValueStore.KeyValueStore) =>
  Effect.gen(function* () {
    const copy = yield* App.store;
    for (const key of yield* store.keys) yield* copy.set(key, (yield* store.get(key))!);
    return copy;
  }).pipe(Effect.orDie);

describe("a fault of the wallet", () => {
  it.effect("in the work, or the end of who runs it, tells the app that it may be done", () =>
    Effect.gen(function* () {
      const { app, wallet } = yield* Phone.reached();
      const broken = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      const first = yield* Phone.next(wallet.requests);
      const exit = yield* Effect.exit(first.answerWith(Effect.die(new Error("a bug"))));
      assert.isTrue(Exit.isFailure(exit));
      assert.include((yield* Effect.flip(broken)).message, "It may have signed and sent it");

      const stopped = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      const second = yield* Phone.next(wallet.requests);
      const answering = yield* Effect.forkChild(second.answerWith(Effect.never), {
        startImmediately: true,
      });
      yield* settled;
      yield* Fiber.interrupt(answering);
      assert.include((yield* Effect.flip(stopped)).message, "It may have signed and sent it");
    }),
  );

  it.effect("in its answer is said: a bigint is no JSON", () =>
    Effect.gen(function* () {
      const { app, wallet } = yield* Phone.reached();
      const asking = yield* app.ask("personal_sign", sign);
      yield* Effect.flatMap(Phone.next(wallet.requests), ({ answerWith }) =>
        answerWith(Effect.succeed({ value: 1n })),
      );
      const { code, message } = yield* Effect.flip(asking);
      assert.strictEqual(code, -32603);
      assert.include(message, "did what personal_sign asks");
    }),
  );

  it.effect("in its store has nothing done, and says so", () =>
    Effect.gen(function* () {
      const { app, store, wallet } = yield* Phone.reached();
      const { times, work } = counted();
      const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      const request = yield* Phone.next(wallet.requests);
      const { set } = store;
      const failing = new KeyValueStore.KeyValueStoreError({ method: "set", message: "full" });
      Object.assign(store, { set: () => Effect.fail(failing) });
      yield* request.answerWith(work);
      assert.strictEqual(times(), 0);
      assert.include((yield* Effect.flip(asking)).message, "did nothing");
      // one that cannot be written down is not shown
      const next = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      assert.include((yield* Effect.flip(next)).message, "did nothing");
      Object.assign(store, { set });
    }),
  );
});

describe("two tabs of a wallet", () => {
  it.effect("both show a request, and one of them does it", () =>
    Effect.gen(function* () {
      const { app, relay, store, wallet } = yield* Phone.reached();
      const tab = yield* Phone.open(relay, store);
      yield* tab.sessions;
      const { times, work } = counted();
      const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      const here = yield* Phone.next(wallet.requests);
      const there = yield* Phone.next(tab.requests);
      const gate = yield* Deferred.make<void>();
      const first = yield* Effect.forkChild(
        here.answerWith(Effect.andThen(Deferred.await(gate), work)),
      );
      yield* settled;
      const second = yield* Effect.forkChild(there.answerWith(work));
      yield* settled;
      assert.strictEqual(times(), 0);
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(first);
      yield* Fiber.join(second);
      assert.strictEqual(times(), 1);
      assert.strictEqual(yield* asking, "0x01");
    }),
  );

  it.effect("take the question away once it is answered in the other", () =>
    Effect.gen(function* () {
      const { app, relay, store, wallet } = yield* Phone.reached();
      const tab = yield* Phone.open(relay, store);
      yield* tab.sessions;
      yield* app.ask("personal_sign", sign);
      const here = yield* Phone.next(wallet.requests);
      const there = yield* Phone.next(tab.requests);
      yield* here.reject;
      yield* there.over;
    }),
  );

  it.effect("the second to open leaves alone what the first is at", () =>
    Effect.gen(function* () {
      const { app, relay, store, wallet } = yield* Phone.reached();
      const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      const request = yield* Phone.next(wallet.requests);
      const gate = yield* Deferred.make<void>();
      const answering = yield* Effect.forkChild(
        request.answerWith(Effect.as(Deferred.await(gate), "0x01")),
      );
      yield* settled;
      yield* Phone.open(relay, store);
      yield* settled;
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(answering);
      assert.strictEqual(yield* asking, "0x01");
    }),
  );
});
