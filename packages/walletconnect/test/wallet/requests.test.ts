/**
 * What an app asks, from its arrival to its answer. The rule under test: nothing is done twice, and
 * nobody is told that nothing was done when it may have been.
 */
import { assert, describe, it } from "@effect/vitest";
import { Cause, Deferred, Effect, Exit, Fiber, Latch, Logger, Result, Scope, Stream } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import * as Wallets from "@ethect/core/Wallets";
import * as Channel from "../../src/protocol/channel.ts";
import * as Envelope from "../../src/protocol/envelope.ts";
import { RelayError } from "../../src/relay/errors.ts";
import { alone } from "../../src/relay/locks.ts";
import type { Relay } from "../../src/relay.ts";
import { Wallet } from "../../src/wallet.ts";
import * as App from "../harness/app.ts";
import { drowsy, settled } from "../harness/clock.ts";
import * as Dapp from "../harness/dapp.ts";
import * as Page from "../harness/page.ts";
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
            ? Effect.fail(new RelayError({ reason: { _tag: "Unreachable" }, message: "away" }))
            : relay.publish(message),
        ),
    }),
  };
  return line;
};

/** Has a store fail in what it does with some names, from here on. */
const failing = (
  store: KeyValueStore.KeyValueStore,
  method: "get" | "set" | "remove",
  isOne: (name: string) => boolean,
) => {
  const before = store[method] as (...all: ReadonlyArray<string>) => Effect.Effect<unknown>;
  const broken = new KeyValueStore.KeyValueStoreError({ method, message: "broken" });
  Object.assign(store, {
    [method]: (name: string, ...rest: ReadonlyArray<string>) =>
      Effect.suspend(() => (isOne(name) ? Effect.fail(broken) : before(name, ...rest))),
  });
};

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
      yield* app.ask("personal_sign", sign, { id: 78 });
      const both = yield* Stream.runCollect(Stream.take(wallet.requests, 2));
      assert.deepStrictEqual(
        both.map(({ method }) => method),
        ["eth_sendTransaction", "personal_sign"],
      );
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
        ["eth_sendTransaction", "personal_sign", "personal_sign"],
      );
      assert.strictEqual(times(), 3);
      assert.isNotEmpty(relay);
    }),
  );

  it.effect(
    "that was answered is not refused when it comes again and the session has changed",
    () =>
      Effect.gen(function* () {
        const tapped: Array<number> = [];
        const { app, session, wallet } = yield* Phone.reached({}, undefined, (relay) => ({
          ...relay,
          publish: (message) =>
            Effect.andThen(
              Effect.sync(() => tapped.push(message.tag)),
              relay.publish(message),
            ),
        }));
        const first = yield* app.ask("personal_sign", sign, { id: 77 });
        yield* Effect.flatMap(Phone.next(wallet.requests), ({ answerWith }) =>
          answerWith(Effect.succeed("0x01")),
        );
        yield* first;
        yield* session.update({ chains: App.chains, accounts: [bob] });
        yield* app.ask("personal_sign", sign, { id: 77 });
        // answered after it, on the same topic
        yield* Effect.exit(Effect.flatten(app.ask("personal_sign", sign)));
        assert.lengthOf(
          tapped.filter((tag) => tag === 1109),
          2,
        );
      }),
  );

  it.effect("is not the one of another app that has the same id", () =>
    Effect.gen(function* () {
      const { app, relay, wallet } = yield* Phone.reached();
      const shown = yield* Dapp.show(relay);
      yield* wallet.pair(shown.uri);
      const settling = yield* Effect.forkChild(shown.settle());
      yield* Effect.flatMap(Phone.next(wallet.proposals), ({ approve }) =>
        approve({ chains: App.chains, accounts: [alice] }),
      );
      const other = yield* Fiber.join(settling);
      const answers = [
        yield* app.ask("personal_sign", [Dapp.hexOf("one"), alice], { id: 7 }),
        yield* other.ask("personal_sign", [Dapp.hexOf("two"), alice], { id: 7 }),
      ];
      yield* Stream.runForEach(Stream.take(wallet.requests, 2), ({ answerWith, ask }) =>
        answerWith(Effect.succeed(`signed ${ask._tag === "Message" ? ask.text : ""}`)),
      );
      assert.deepStrictEqual(yield* Effect.all(answers), ["signed one", "signed two"]);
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

  it.effect("whose answer finds no network is answered once there is one", () =>
    Effect.gen(function* () {
      const line = cut();
      const { app, store, wallet } = yield* Phone.reached({}, undefined, line.of);
      const { times, work } = counted();
      const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      const request = yield* Phone.next(wallet.requests);
      line.away = true;
      const answering = yield* Effect.forkChild(request.answerWith(work));
      yield* TestClock.adjust("2 minutes");
      yield* Fiber.join(answering);
      line.away = false;
      yield* TestClock.adjust("1 minute");
      assert.strictEqual(yield* asking, "0x01");
      yield* settled;
      assert.strictEqual(times(), 1);
      assert.deepStrictEqual(yield* statesIn(store), [
        { state: "done", params: null, answered: false },
      ]);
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
      yield* app.ask("personal_sign", sign, { id: 1, expiry: 901 });
      yield* app.ask("personal_sign", sign, { id: 2, expiry: 60 });
      yield* app.ask("personal_sign", sign, { id: 3, expiry: 903 });
      yield* Stream.runDrain(Stream.take(wallet.requests, 3));
      const looking = Latch.makeUnsafe(false);
      const reading = yield* wallet.requests.pipe(
        Stream.tap(() => looking.await),
        Stream.take(2),
        Stream.runCollect,
        Effect.forkChild({ startImmediately: true }),
      );
      yield* TestClock.adjust("1 minute");
      yield* looking.open;
      assert.deepStrictEqual(
        (yield* Fiber.join(reading)).map(({ expiresAt }) => expiresAt.epochMilliseconds),
        [901_000, 903_000],
      );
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
      // what a person can do about it is in the words
      const elsewhere = yield* app.ask("personal_sign", sign, { chainId: "eip155:10" });
      assert.include((yield* Effect.flip(elsewhere)).message, "connect again with this chain");
      assert.deepStrictEqual(yield* statesIn(store), []);
      yield* app.ask("personal_sign", sign);
      assert.strictEqual((yield* Phone.next(wallet.requests)).method, "personal_sign");
    }),
  );

  it.effect("in how deep or how long it is does not stop the wallet", () =>
    Effect.gen(function* () {
      const { app, relay, wallet } = yield* Phone.reached();
      const typed = (type: string, message: string) =>
        `{"types":{"A":[{"name":"a","type":"${type}"}]},"primaryType":"A","domain":{},"message":${message}}`;
      const lists = "[]".repeat(100_000);
      const before = performance.now();
      for (const params of [
        // a type that is a list of lists, and a name that takes its square to read
        [alice, typed(`A${lists}`, "{}")],
        [alice, typed(`${lists}x`, "{}")],
        // no JSON: a hundred thousand quotes with no other one to close them
        [alice, `"${String.raw`\"`.repeat(100_000)}`],
      ]) {
        const asking = yield* app.ask("eth_signTypedData_v4", params);
        assert.strictEqual((yield* Effect.flip(asking)).code, -32602);
      }
      // a struct in itself, and params, deeper than what writes them can go
      yield* app.ask("eth_signTypedData_v4", [
        alice,
        typed("A", `${'{"a":'.repeat(30_000)}{}${"}".repeat(30_000)}`),
      ]);
      // no client writes this one, so it is sealed by hand
      const deep = `${"[".repeat(100_000)}${"]".repeat(100_000)}`;
      const request = `{"method":"personal_sign","params":["0x00","${alice}",${deep}],"expiryTimestamp":900}`;
      const text = `{"id":5,"jsonrpc":"2.0","method":"wc_sessionRequest","params":{"chainId":"eip155:1","request":${request}}}`;
      const message = yield* Envelope.seal(app.room.key, text);
      yield* relay.publish({ topic: app.room.topic, message, tag: 1108, ttl: 900 });
      yield* app.ask("personal_sign", [Dapp.hexOf("next"), alice]);
      const { ask } = yield* wallet.requests.pipe(
        Stream.filter(({ ask }) => "text" in ask && ask.text === "next"),
        Phone.next,
      );
      assert.propertyVal(ask, "text", "next");
      assert.isBelow(performance.now() - before, 5000);
    }),
  );

  it.effect("is over at the time it names, and counts from its id when it names none", () =>
    Effect.gen(function* () {
      const today = 1_798_069_190;
      yield* TestClock.setTime(today * 1000);
      const { app, wallet } = yield* Phone.reached();
      const day = 24 * 60 * 60;
      const send = (id: number, more: object) =>
        app.say(
          "wc_sessionRequest",
          { chainId: "eip155:1", request: { method: "personal_sign", params: sign, ...more } },
          id,
        );
      const idAt = (seconds: number) => seconds * 1_000_000;
      const until = Effect.map(Phone.next(wallet.requests), (request) =>
        Effect.as(request.reject, request.expiresAt.epochMilliseconds / 1000 - today),
      ).pipe(Effect.flatten);
      yield* send(1, { expiry: today + 300 });
      assert.strictEqual(yield* until, 300);
      yield* send(2, { expiryTimestamp: today + 30 * day });
      assert.strictEqual(yield* until, 7 * day);
      yield* send(3, {});
      assert.strictEqual(yield* until, day);
      yield* send(idAt(today - 60), {});
      assert.strictEqual(yield* until, day - 60);
      // one that a relay kept, and gives again
      const old = yield* send(idAt(today - 2 * day), {});
      assert.strictEqual((yield* Effect.flip(old)).code, 8000);
      // also under an id that is a text, and with a time that is further than any may be
      yield* send(String(idAt(today - 60)) as never, {});
      assert.strictEqual(yield* until, day - 60);
      const text = yield* send(String(idAt(today - 2 * day)) as never, {});
      assert.strictEqual((yield* Effect.flip(text)).code, 8000);
      const far = { expiryTimestamp: today + 365 * day };
      yield* send(idAt(today - day), far);
      assert.strictEqual(yield* until, 6 * day);
      const late = yield* send(idAt(today - 8 * day), far);
      assert.strictEqual((yield* Effect.flip(late)).code, 8000);
    }),
  );

  it.effect("is refused when 20 of the app wait already", () =>
    Effect.gen(function* () {
      const { app, wallet } = yield* Phone.reached();
      for (let id = 1; id <= 20; id++) yield* app.ask("personal_sign", sign, { id });
      const more = yield* app.ask("personal_sign", sign, { id: 21 });
      assert.strictEqual((yield* Effect.flip(more)).code, -32005);
      yield* Effect.flatMap(Phone.next(wallet.requests), ({ reject }) => reject);
      yield* app.ask("personal_sign", sign, { id: 50 });
      const all = yield* Stream.runCollect(Stream.take(wallet.requests, 20));
      assert.lengthOf(all, 20);
    }),
  );

  it.effect("is refused when it does not fit beside the others of its app", () =>
    Effect.gen(function* () {
      const { app, wallet } = yield* Phone.reached();
      // the largest contract that may be: 128 KiB
      const deploy = [{ data: `0x${"60".repeat(128 * 1024)}` }];
      yield* app.ask("eth_sendTransaction", deploy, { id: 1 });
      const first = yield* Phone.next(wallet.requests);
      const more = yield* app.ask("eth_sendTransaction", deploy, { id: 2 });
      assert.strictEqual((yield* Effect.flip(more)).code, -32005);
      // a small one has room, and the large one too once the first is answered
      yield* app.ask("personal_sign", sign, { id: 3 });
      yield* first.reject;
      yield* app.ask("eth_sendTransaction", deploy, { id: 4 });
      const left = yield* Stream.runCollect(Stream.take(wallet.requests, 2));
      assert.deepStrictEqual(
        left.map(({ method }) => method),
        ["personal_sign", "eth_sendTransaction"],
      );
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

describe("an answer", () => {
  it.effect("says whether the app gets it: a refusal is one, and what comes too late is none", () =>
    Effect.gen(function* () {
      const { app, wallet } = yield* Phone.reached();
      const { times, work } = counted();
      const asked = Effect.gen(function* () {
        yield* app.ask("eth_sendTransaction", [{ to: bob }]);
        return yield* Phone.next(wallet.requests);
      });
      const one = yield* asked;
      assert.isTrue(yield* one.answerWith(work));
      assert.isFalse(yield* one.answerWith(work));
      const two = yield* asked;
      const poor = new Wallet.Refusal({ code: -32000, message: "insufficient funds" });
      assert.isTrue(yield* two.answerWith(Effect.fail(poor)));
      const three = yield* asked;
      yield* three.reject;
      assert.isFalse(yield* three.answerWith(work));
      const four = yield* asked;
      yield* TestClock.adjust("15 minutes");
      assert.isFalse(yield* four.answerWith(work));
      const five = yield* asked;
      yield* app.say("wc_sessionDelete", { code: 6000, message: "" });
      yield* five.over;
      assert.isFalse(yield* five.answerWith(work));
      assert.strictEqual(times(), 1);
    }),
  );

  it.effect("that is given up before it began leaves the question as it was", () =>
    Effect.gen(function* () {
      const { app, store, wallet } = yield* Phone.reached();
      const { times, work } = counted();
      const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      const request = yield* Phone.next(wallet.requests);
      const [name] = (yield* store.keys).filter((key) => key.includes("/request/"));
      // another tab is at it
      const there = yield* Effect.scope.pipe(Effect.flatMap(Scope.fork));
      yield* Scope.provide(alone(name!), there);
      const answering = yield* Effect.forkChild(request.answerWith(work));
      yield* settled;
      yield* Fiber.interrupt(answering);
      yield* Scope.close(there, Exit.void);
      assert.strictEqual(times(), 0);
      assert.isTrue(yield* request.answerWith(work));
      assert.strictEqual(yield* asking, "0x01");
    }),
  );
});

describe("a question", () => {
  it.effect("that is given up while its store cannot be read still waits", () =>
    Effect.gen(function* () {
      const { app, store, wallet } = yield* Phone.reached();
      const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      const request = yield* Phone.next(wallet.requests);
      const [name] = (yield* store.keys).filter((key) => key.includes("/request/"));
      const there = yield* Effect.flatMap(Effect.scope, Scope.fork);
      yield* Scope.provide(alone(name!), there);
      const answering = yield* Effect.forkChild(request.answerWith(Effect.succeed("0x01")));
      yield* settled;
      const { get } = store;
      failing(store, "get", () => true);
      yield* Fiber.interrupt(answering);
      Object.assign(store, { get });
      yield* Scope.close(there, Exit.void);
      assert.isTrue(yield* request.answerWith(Effect.succeed("0x02")));
      assert.strictEqual(yield* asking, "0x02");
    }),
  );

  it.effect("is not taken away by an answer that its own app sends", () =>
    Effect.gen(function* () {
      const { app, relay, wallet } = yield* Phone.reached();
      yield* app.ask("eth_sendTransaction", [{ to: bob }], { id: 7 });
      const request = yield* Phone.next(wallet.requests);
      const channel = yield* Channel.make(relay);
      const asked = { _tag: "Request", id: 7, method: "wc_sessionRequest", params: null } as const;
      yield* channel.answer(app.room, asked, Result.succeed("0xpaid"));
      yield* settled;
      assert.isTrue(yield* request.answerWith(Effect.succeed("0x01")));
    }),
  );

  it.effect("that only reads the wallet is not written down, and neither is a no to it", () =>
    Effect.gen(function* () {
      const { app, store, wallet } = yield* Phone.reached();
      const asking = yield* app.ask("wallet_getCapabilities", [alice]);
      const { reject } = yield* Phone.next(wallet.requests);
      assert.deepStrictEqual(yield* statesIn(store), []);
      yield* reject;
      assert.strictEqual((yield* Effect.flip(asking)).code, 4001);
      assert.deepStrictEqual(yield* statesIn(store), []);
    }),
  );
});

describe("a wallet of an earlier version, next to a newer one", () => {
  it.effect("asks nobody again of a request the other one has written down", () =>
    Effect.gen(function* () {
      const { app, close, relay, store, wallet } = yield* Phone.reached();
      yield* Effect.forkChild(yield* app.ask("eth_sendTransaction", [{ to: bob }]));
      yield* Phone.next(wallet.requests);
      const [name] = (yield* store.keys).filter((key) => key.includes("/request/"));
      yield* close;
      // it may be done: this version cannot read it
      const newer = JSON.stringify({ version: 2 });
      yield* store.set(name!, newer);
      yield* store.set(`walletconnect/wallet/code/${"0a".repeat(32)}`, newer);
      const again = yield* Phone.open(relay, store);
      const asked = yield* Effect.forkChild(Phone.next(again.requests));
      yield* settled;
      assert.isUndefined(asked.pollUnsafe());
      assert.strictEqual(yield* store.get(name!), newer);
      assert.strictEqual(yield* store.get(`walletconnect/wallet/code/${"0a".repeat(32)}`), newer);
    }),
  );

  it.effect("keeps what was asked and paid in a session of the other one", () =>
    Effect.gen(function* () {
      const { app, close, relay, session, store, wallet } = yield* Phone.reached();
      yield* Effect.forkChild(yield* app.ask("eth_sendTransaction", [{ to: bob }]));
      const request = yield* Phone.next(wallet.requests);
      assert.isTrue(yield* request.answerWith(Effect.succeed("0x01")));
      yield* wallet.batches.set(session, { id: "1", chainId: 1, atomic: true, whole: true });
      yield* close;
      const name = `walletconnect/wallet/session/${session.topic}`;
      const newer = JSON.stringify({ ...JSON.parse((yield* store.get(name))!), v: 2 });
      yield* store.set(name, newer);
      const before = yield* store.keys;
      assert.lengthOf(
        before.filter((key) => /\/(?:request|batch)\//.test(key)),
        2,
      );
      const again = yield* Phone.open(relay, store);
      assert.deepStrictEqual(yield* again.sessions, []);
      yield* settled;
      assert.deepStrictEqual(yield* store.keys, before);
      assert.strictEqual(yield* store.get(name), newer);
    }),
  );
});

describe("an answer that waits for another tab", () => {
  /** A request whose lock another tab has. */
  const held = Effect.gen(function* () {
    const { app, session, store, wallet } = yield* Phone.reached();
    const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }], { expiry: 60 });
    const request = yield* Phone.next(wallet.requests);
    const [name] = (yield* store.keys).filter((key) => key.includes("/request/"));
    const there = yield* Effect.scope.pipe(Effect.flatMap(Scope.fork));
    yield* Scope.provide(alone(name!), there);
    return { asking, name: name!, release: Scope.close(there, Exit.void), request, session, store };
  });

  it.effect("waits no longer than its app does, and does nothing", () =>
    Effect.gen(function* () {
      const { times, work } = counted();
      for (const isTime of [false, true]) {
        const { release, request, session } = yield* held;
        const answering = yield* Effect.forkChild(request.answerWith(work));
        yield* settled;
        assert.isUndefined(answering.pollUnsafe());
        yield* isTime ? TestClock.adjust("1 minute") : session.disconnect;
        // the other tab is still at it
        assert.isFalse(yield* Fiber.join(answering));
        yield* request.over;
        yield* release;
        yield* settled;
      }
      assert.strictEqual(times(), 0);
    }),
  );

  it.effect("and is given up after a sleep closes the question", () =>
    drowsy((sleep) =>
      Effect.gen(function* () {
        const { release, request } = yield* held;
        const answering = yield* Effect.forkChild(request.answerWith(Effect.succeed("0x01")));
        yield* settled;
        sleep(60_000);
        yield* Fiber.interrupt(answering);
        yield* release;
        const over = yield* Effect.forkChild(request.over);
        yield* settled;
        assert.isDefined(over.pollUnsafe());
      }),
    ),
  );

  it.effect("and finds that it was closed in the middle tells the app so, and does nothing", () =>
    Effect.gen(function* () {
      const { asking, name, release, request, store } = yield* held;
      const { times, work } = counted();
      const answering = yield* Effect.forkChild(request.answerWith(work));
      yield* settled;
      const begun = { ...JSON.parse((yield* store.get(name))!), state: "begun" };
      yield* store.set(name, JSON.stringify(begun));
      yield* release;
      assert.isFalse(yield* Fiber.join(answering));
      assert.strictEqual(times(), 0);
      assert.include((yield* Effect.flip(asking)).message, "It may have signed and sent it");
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

  it.effect("does nothing after a sleep, though no timer said that the time is over", () =>
    drowsy((sleep) =>
      Effect.gen(function* () {
        const { app, wallet } = yield* Phone.reached();
        const { times, work } = counted();
        yield* app.ask("personal_sign", sign);
        const request = yield* Phone.next(wallet.requests);
        sleep(16 * 60 * 1000);
        yield* request.answerWith(work);
        assert.strictEqual(times(), 0);
        yield* request.over;
      }),
    ),
  );

  it.effect("does nothing once another tab ended the session", () =>
    Effect.gen(function* () {
      for (const says of ["yes", "no"]) {
        const { app, session, store, wallet } = yield* Phone.reached();
        const { times, work } = counted();
        const asking = yield* Effect.forkChild(
          Effect.flatten(app.ask("personal_sign", sign)).pipe(Effect.exit),
        );
        const request = yield* Phone.next(wallet.requests);
        yield* store.remove(`walletconnect/wallet/session/${session.topic}`);
        yield* says === "yes" ? request.answerWith(work) : request.reject;
        assert.strictEqual(times(), 0);
        yield* request.over;
        // nobody is there to hear a no
        yield* settled;
        assert.isUndefined(asking.pollUnsafe());
      }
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

  it.effect("is refused when only the store, or only this tab, knows that it is not allowed", () =>
    Effect.gen(function* () {
      const { app, session, store, wallet } = yield* Phone.reached();
      const { times, work } = counted();
      // another tab took the account back, and nothing said so here yet
      const asking = yield* app.ask("personal_sign", sign);
      const request = yield* Phone.next(wallet.requests);
      const [name = ""] = (yield* store.keys).filter((key) => key.includes("/session/"));
      const written = (yield* store.get(name))!;
      yield* store.set(name, written.replaceAll(new RegExp(alice, "gi"), bob));
      yield* request.answerWith(work);
      assert.strictEqual((yield* Effect.flip(asking)).code, 4100);
      // this one takes it back, and the store does not take it
      yield* store.set(name, written);
      const again = yield* app.ask("personal_sign", sign);
      const next = yield* Phone.next(wallet.requests);
      failing(store, "set", (key) => key === name);
      yield* session.update({ chains: App.chains, accounts: [bob] });
      yield* next.answerWith(work);
      assert.strictEqual((yield* Effect.flip(again)).code, 4100);
      assert.strictEqual(times(), 0);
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
      yield* Phone.next(wallet.requests);
      yield* TestClock.adjust("1 second");
      yield* app.ask("personal_sign", [Dapp.hexOf("later"), alice], { id: 1 });
      yield* Stream.runDrain(Stream.take(wallet.requests, 2));
      yield* close;
      // a store gives its names in any order
      const names = store.keys.pipe(Effect.map((all) => [...all].reverse()));
      const again = yield* Phone.open(relay, Object.assign(store, { keys: names }));
      const request = yield* Phone.next(again.requests);
      assert.propertyVal(request.ask, "text", "Hi");
      yield* request.answerWith(Effect.succeed("0x01"));
      assert.strictEqual(yield* asking, "0x01");
      assert.propertyVal((yield* Phone.next(again.requests)).ask, "text", "later");
    }),
  );

  it.effect("until a request is over asks nobody, and keeps nothing of it", () =>
    Effect.gen(function* () {
      // the relay may give a request again for a minute after its end, and it is known until then
      for (const { isKnown, stops } of [
        { stops: "15 minutes", isKnown: true },
        { stops: "16 minutes", isKnown: false },
      ] as const) {
        const { app, close, relay, store, wallet } = yield* Phone.reached();
        yield* app.ask("personal_sign", sign);
        yield* Phone.next(wallet.requests);
        yield* close;
        yield* TestClock.adjust(stops);
        const again = yield* Phone.open({ ...relay, subscribe: () => Effect.void }, store);
        const waiting = yield* Effect.forkChild(Phone.next(again.requests));
        yield* settled;
        assert.isUndefined(waiting.pollUnsafe());
        assert.lengthOf(yield* statesIn(store), isKnown ? 1 : 0);
        yield* TestClock.adjust("1 minute");
        yield* settled;
        assert.deepStrictEqual(yield* statesIn(store), []);
        yield* Fiber.interrupt(waiting);
      }
    }),
  );

  it.effect("and whose session no longer allows a request that waits refuses it", () =>
    Effect.gen(function* () {
      const { app, close, relay, store, wallet } = yield* Phone.reached();
      const asking = yield* app.ask("personal_sign", sign);
      yield* Phone.next(wallet.requests);
      yield* close;
      // another tab took the account back, and is closed as well
      const [name] = (yield* store.keys).filter((key) => key.includes("/session/"));
      yield* store.set(name!, (yield* store.get(name!))!.replaceAll(new RegExp(alice, "gi"), bob));
      const again = yield* Phone.open(relay, store);
      const { code, message } = yield* Effect.flip(asking);
      assert.strictEqual(code, 4100);
      assert.include(message, "This session has no account");
      const waiting = yield* Effect.forkChild(Phone.next(again.requests));
      yield* settled;
      assert.isUndefined(waiting.pollUnsafe());
      assert.deepStrictEqual(
        (yield* statesIn(store)).map(({ state }) => state),
        ["done"],
      );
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
            yield* Deferred.succeed(left, yield* App.copyOf(store));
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

describe("a fault of the wallet", () => {
  it.effect("in the work, or the end of who runs it, tells the app that it may be done", () =>
    Effect.gen(function* () {
      const { app, wallet } = yield* Phone.reached();
      const broken = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      const first = yield* Phone.next(wallet.requests);
      const logged: Array<unknown> = [];
      const logger = Logger.make(({ cause }) => void logged.push(Cause.squash(cause)));
      // it ends well: whoever runs it goes on, and what broke is in the log
      yield* first
        .answerWith(Effect.die(new Error("a bug")))
        .pipe(Effect.provide(Logger.layer([logger])));
      assert.deepStrictEqual(logged, [new Error("a bug")]);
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

  it.effect("is not what a clear refusal is, though something beside it was stopped", () =>
    Effect.gen(function* () {
      const { app, wallet } = yield* Phone.reached();
      const asking = yield* app.ask("personal_sign", sign);
      const refusal = new Wallet.Refusal({ code: 4100, message: "Not today" });
      const both = Cause.combine(Cause.interrupt(1), Cause.fail(refusal));
      yield* Effect.flatMap(Phone.next(wallet.requests), ({ answerWith }) =>
        answerWith(Effect.failCause(both)),
      );
      assert.strictEqual((yield* Effect.flip(asking)).code, 4100);
    }),
  );

  it.effect("in its answer is said: one that is too long for the relay", () =>
    Effect.gen(function* () {
      const { app, wallet } = yield* Phone.reached({}, undefined, (relay) => ({
        ...relay,
        publish: (message) =>
          message.message.length > 10_000
            ? Effect.fail(new RelayError({ reason: { _tag: "TooLong" }, message: "too long" }))
            : relay.publish(message),
      }));
      const asking = yield* app.ask("personal_sign", sign);
      yield* Effect.flatMap(Phone.next(wallet.requests), ({ answerWith }) =>
        answerWith(Effect.succeed("0x00".repeat(5000))),
      );
      const { code, message } = yield* Effect.flip(asking);
      assert.strictEqual(code, -32603);
      assert.include(message, "did what personal_sign asks");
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

  it.effect("in what its store reads of a session leaves a no as it is, and does nothing", () =>
    Effect.gen(function* () {
      for (const says of ["yes", "no"]) {
        const { app, store, wallet } = yield* Phone.reached();
        const { times, work } = counted();
        const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
        const request = yield* Phone.next(wallet.requests);
        // the request is read, under its lock: nobody did it
        failing(store, "get", (name) => name.includes("/session/"));
        yield* says === "yes" ? request.answerWith(work) : request.reject;
        const { code, message } = yield* Effect.flip(asking);
        assert.strictEqual(code, says === "yes" ? -32603 : 4001);
        assert.strictEqual(message.includes("did nothing"), says === "yes");
        assert.strictEqual(times(), 0);
      }
    }),
  );

  it.effect("in what its store reads of a request says so: another tab may have paid", () =>
    Effect.gen(function* () {
      for (const says of ["yes", "no"]) {
        const { app, close, relay, store, wallet } = yield* Phone.reached();
        const { times, work } = counted();
        const theirs = { ...store };
        const tab = yield* Phone.open(relay, theirs);
        yield* tab.sessions;
        const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
        yield* Phone.next(wallet.requests);
        const there = yield* Phone.next(tab.requests);
        // the other tab sent it, and is closed before the app was told
        const [name] = (yield* store.keys).filter((key) => key.includes("/request/"));
        const paid = { ...JSON.parse((yield* store.get(name!))!), params: null, state: "done" };
        const answer = `{"id":${paid.id},"jsonrpc":"2.0","result":"0xpaid"}`;
        yield* close;
        yield* store.set(name!, JSON.stringify({ ...paid, answer }));

        failing(theirs, "get", (name) => name.includes("/request/"));
        yield* says === "yes" ? there.answerWith(work) : there.reject;
        const { code, message } = yield* Effect.flip(asking);
        assert.strictEqual(code, -32603);
        assert.include(message, "could not read what it kept of this request");
        assert.include(message, "Look in the wallet before you ask again");
        assert.strictEqual(times(), 0);

        // and what the other one kept is still there for the next start
        yield* settled;
        assert.include(yield* store.get(name!), "0xpaid");
      }
    }),
  );

  it.effect("in what its store reads as a request comes says so, and shows nothing", () =>
    Effect.gen(function* () {
      const { app, store, wallet } = yield* Phone.reached();
      const { get } = store;
      for (const at of [1, 2]) {
        let read = 0;
        failing(store, "get", (name) => name.includes("/request/") && ++read === at);
        const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
        const { code, message } = yield* Effect.flip(asking);
        assert.strictEqual(code, -32603);
        assert.include(message, "could not read what it kept of this request");
        assert.strictEqual(read, at);
        Object.assign(store, { get });
      }
      const waiting = yield* Effect.forkChild(Phone.next(wallet.requests));
      yield* settled;
      assert.isUndefined(waiting.pollUnsafe());
      yield* Fiber.interrupt(waiting);
    }),
  );

  it.effect("in what its store wrote is not asked again, though it said that it failed", () =>
    Effect.gen(function* () {
      const { app, close, relay, store } = yield* Phone.reached();
      const { set } = store;
      const full = new KeyValueStore.KeyValueStoreError({ method: "set", message: "full" });
      let times = 0;
      Object.assign(store, {
        set: (name: string, value: string) =>
          name.includes("/request/") && ++times === 1
            ? Effect.andThen(set(name, value), Effect.fail(full))
            : set(name, value),
      });
      const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      assert.include((yield* Effect.flip(asking)).message, "did nothing");
      yield* close;
      const again = yield* Phone.open({ ...relay, subscribe: () => Effect.void }, store);
      const waiting = yield* Effect.forkChild(Phone.next(again.requests));
      yield* settled;
      assert.isUndefined(waiting.pollUnsafe());
      yield* Fiber.interrupt(waiting);
    }),
  );

  it.effect("in its store has a request forgotten: it is not asked again at the next start", () =>
    Effect.gen(function* () {
      const full = new KeyValueStore.KeyValueStoreError({ method: "set", message: "full" });
      for (const { says, removes } of [
        { says: "yes", removes: true },
        { says: "no", removes: true },
        { says: "yes", removes: false },
        { says: "no", removes: false },
      ]) {
        const { app, close, relay, store, wallet } = yield* Phone.reached();
        const { times, work } = counted();
        const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
        const request = yield* Phone.next(wallet.requests);
        const { remove, set } = store;
        Object.assign(store, {
          set: () => Effect.fail(full),
          ...(removes ? {} : { remove: () => Effect.fail(full) }),
        });
        yield* says === "yes" ? request.answerWith(work) : request.reject;
        const { code, message } = yield* Effect.flip(asking);
        // a no is a no, whatever the store does with it
        assert.strictEqual(code, says === "yes" ? -32603 : 4001);
        if (says === "yes") {
          assert.strictEqual(message.includes("did nothing"), removes);
          assert.strictEqual(message.includes("may ask its user again"), !removes);
        }
        assert.strictEqual(times(), 0);

        yield* close;
        Object.assign(store, { remove, set });
        // the relay of a phone gives a message once
        const again = yield* Phone.open({ ...relay, subscribe: () => Effect.void }, store);
        const waiting = yield* Effect.forkChild(Phone.next(again.requests));
        yield* settled;
        assert.strictEqual(waiting.pollUnsafe() === undefined, removes, `${says} ${removes}`);
        yield* Fiber.interrupt(waiting);
      }
    }),
  );

  it.effect("in its store does not have done again what was done", () =>
    Effect.gen(function* () {
      const { app, close, relay, store, wallet } = yield* Phone.reached();
      const { times, work } = counted();
      const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      const request = yield* Phone.next(wallet.requests);
      const { set } = store;
      const full = new KeyValueStore.KeyValueStoreError({ method: "set", message: "full" });
      yield* request.answerWith(
        // full from here on: the answer cannot be written down
        Effect.tap(work, () =>
          Effect.sync(() => Object.assign(store, { set: () => Effect.fail(full) })),
        ),
      );
      assert.strictEqual(yield* asking, "0x01");
      yield* close;
      Object.assign(store, { set });
      const again = yield* Phone.open(relay, store);
      const waiting = yield* Effect.forkChild(Phone.next(again.requests));
      yield* settled;
      assert.isUndefined(waiting.pollUnsafe());
      assert.strictEqual(times(), 1);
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
      // nor one that breaks what writes it, as a list in a list ten thousand times does in some engines
      Object.assign(store, { set: () => Effect.die(new RangeError("Maximum call stack size")) });
      const broken = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      assert.strictEqual((yield* Effect.flip(broken)).code, -32602);
      Object.assign(store, { set });
      yield* app.ask("personal_sign", sign);
      assert.strictEqual((yield* Phone.next(wallet.requests)).method, "personal_sign");
    }),
  );

  it.effect("in the storage of its page, which is full, has nothing done on any visit", () =>
    Effect.gen(function* () {
      const { app, close, relay, store } = yield* Phone.reached();
      yield* close;
      const page = yield* Page.storage;
      for (const name of yield* store.keys) page.items.set(name, (yield* store.get(name))!);
      page.fill();
      const { times, work } = counted();
      const visit = Effect.gen(function* () {
        const wallet = yield* Phone.open(relay, yield* KeyValueStore.KeyValueStore);
        yield* wallet.requests.pipe(
          Stream.runForEach(({ answerWith }) => answerWith(work)),
          Effect.forkScoped,
        );
        // a relay gives it again to a page that is loaded again
        const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }], { id: 77 });
        return yield* Effect.match(asking, {
          onSuccess: () => "done",
          onFailure: ({ message }) => message,
        });
      }).pipe(Effect.scoped, Effect.provide(Wallets.storage));
      const nothing = "The wallet could not write down this request, and did nothing";
      assert.deepStrictEqual([yield* visit, yield* visit], [nothing, nothing]);
      assert.strictEqual(times(), 0);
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
      assert.isTrue(yield* Fiber.join(first));
      assert.isFalse(yield* Fiber.join(second));
      assert.strictEqual(times(), 1);
      assert.strictEqual(yield* asking, "0x01");
    }),
  );

  it.effect("do not write over each other: what one began, the other does not show again", () =>
    Effect.gen(function* () {
      const { app, relay, store, wallet } = yield* Phone.reached();
      // the second tab looks before the first one wrote, and writes after it began
      let looked = 0;
      const late: KeyValueStore.KeyValueStore = {
        ...store,
        get: (name) =>
          name.includes("/request/") && ++looked === 1
            ? Effect.andThen(settled, Effect.succeed(undefined))
            : store.get(name),
      };
      const tab = yield* Phone.open(relay, late);
      yield* tab.sessions;
      yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      const gate = yield* Deferred.make<void>();
      const request = yield* Phone.next(wallet.requests);
      const answering = yield* Effect.forkChild(
        request.answerWith(Effect.as(Deferred.await(gate), "0x01")),
      );
      const waiting = yield* Effect.forkChild(Phone.next(tab.requests));
      yield* settled;
      yield* settled;
      assert.deepStrictEqual(
        (yield* statesIn(store)).map(({ state }) => state),
        ["begun"],
      );
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(answering);
      yield* settled;
      assert.isUndefined(waiting.pollUnsafe());
      assert.isAbove(looked, 1);
    }),
  );

  it.effect("with no Web Locks say nothing of each other: the one that is at it answers", () =>
    Effect.gen(function* () {
      yield* Page.unlocked;
      const { app, relay, store, wallet } = yield* Phone.reached();
      const tab = yield* Phone.open(relay, store);
      yield* tab.sessions;
      const { times, work } = counted();
      const asking = yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      const here = yield* Phone.next(wallet.requests);
      const there = yield* Phone.next(tab.requests);
      const gate = yield* Deferred.make<void>();
      const answering = yield* Effect.forkChild(
        here.answerWith(Effect.andThen(Deferred.await(gate), work)),
      );
      yield* settled;
      assert.isFalse(yield* there.answerWith(work));
      yield* settled;
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(answering);
      assert.strictEqual(yield* asking, "0x01");
      assert.strictEqual(times(), 1);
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
