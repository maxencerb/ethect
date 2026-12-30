import { assert, describe, it } from "@effect/vitest";
import {
  Cause,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Queue,
  Result,
  Scope,
  Stream,
} from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import * as Wallet from "@ethect/core/rpc/Wallet";
import { readdirSync, readFileSync } from "node:fs";
import { WalletConnect } from "../../src/index.ts";
import * as Channel from "../../src/protocol/channel.ts";
import { keyOf } from "../../src/protocol/hex.ts";
import * as Keys from "../../src/protocol/keys.ts";
import { Relay } from "../../src/relay.ts";
import { app, chains, connected, optimism, start, store } from "../harness/app.ts";
import { breaking, memory, requested, until } from "../harness/ask.ts";
import * as Phone from "../harness/phone.ts";
import { tap } from "../harness/tap.ts";
import { alice, approving, metadata, type Paired, scan } from "../harness/wallet.ts";

/** The code shown now, and the one after. */
const shown = (service: WalletConnect.WalletConnect["Service"]) =>
  Effect.gen(function* () {
    const codes = yield* Queue.unbounded<WalletConnect.Code | undefined>();
    yield* service.code.pipe(
      Stream.runForEach((code) => Queue.offer(codes, Option.getOrUndefined(code))),
      Effect.forkScoped,
    );
    return codes;
  });

/** What waited was interrupted: it has no failure to show. */
const isInterrupted = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause);

const gaveUp = { code: 7000, message: "The app gave up this connection before it was approved" };

/**
 * The wallet is told that its session is over, and why. Its settle is not answered with an error
 * besides: the kit of Reown forgets the session at the error, says nothing of it, and then fails at
 * the end that follows.
 */
const told = (
  wallet: Paired & { readonly settled: Effect.Effect<unknown, unknown> },
  why: { readonly code: number; readonly message: string },
) =>
  Effect.gen(function* () {
    const { method, params } = yield* Queue.take(wallet.inbox);
    assert.deepStrictEqual({ method, params }, { method: "wc_sessionDelete", params: why });
    const settled = yield* Effect.forkChild(Effect.exit(wallet.settled), {
      startImmediately: true,
    });
    yield* Effect.repeat(Effect.yieldNow, { times: 20 });
    assert.isUndefined(settled.pollUnsafe());
    yield* Fiber.interrupt(settled);
  });

describe("connect", () => {
  it.effect("shows a code, and gives the session a wallet approved", () =>
    Effect.gen(function* () {
      const { relay, service } = yield* app;
      const codes = yield* shown(service);
      assert.isUndefined(yield* Queue.take(codes));
      const { approval, uri } = yield* service.connect();
      assert.match(
        uri,
        /^wc:[0-9a-f]{64}@2\?expiryTimestamp=300&relay-protocol=irn&symKey=[0-9a-f]{64}$/,
      );
      assert.strictEqual((yield* Queue.take(codes))?.uri, uri);
      const proposal = yield* scan(relay, uri);
      const wallet = yield* proposal.approve({ namespaces: approving([1, 8453]) });
      const session = yield* approval;
      assert.isUndefined(yield* Queue.take(codes));
      assert.strictEqual(session.topic, wallet.topic);
      assert.deepStrictEqual(session.peer, metadata);
      assert.isTrue(yield* Effect.orDie(wallet.settled));
      const approved = yield* session.get;
      assert.deepStrictEqual(
        approved.accounts.map(({ address, chainId }) => [chainId, address]),
        [
          [1, alice.toLowerCase()],
          [8453, alice.toLowerCase()],
        ],
      );
      assert.strictEqual(approved.expiresAt.epochMilliseconds, Duration.toMillis("7 days"));
      assert.deepStrictEqual(yield* service.sessions, [session]);
    }),
  );

  it.effect("tells the wallet what the app says of itself, and its properties", () =>
    Effect.gen(function* () {
      const sessionProperties = { expiry: "1 day" };
      const scopedProperties = { "eip155:8453": { paymaster: { url: "https://example.com" } } };
      const { proposal } = yield* connected(undefined, {
        methods: ["personal_sign"],
        sessionProperties,
        scopedProperties,
      });
      const { params } = proposal;
      assert.deepStrictEqual(params["sessionProperties"], sessionProperties);
      assert.deepStrictEqual(params["scopedProperties"], scopedProperties);
      assert.deepStrictEqual(params["requiredNamespaces"], {});
      assert.deepStrictEqual(params["optionalNamespaces"], {
        eip155: {
          chains: ["eip155:1", "eip155:8453"],
          methods: ["personal_sign"],
          events: ["chainChanged", "accountsChanged"],
        },
      });
    }),
  );

  it.effect("starts on the first chain of the app that the wallet approved", () =>
    Effect.gen(function* () {
      // one the app did not ask for comes first, and the first one it asked for is missing
      const { session } = yield* connected({ namespaces: approving([137, 8453]) });
      assert.strictEqual(
        yield* Effect.orDie(requested(session, { method: "eth_chainId" })),
        "0x2105",
      );
      const { accounts } = yield* session.get;
      assert.deepStrictEqual(
        accounts.map(({ chainId }) => chainId),
        [137, 8453],
      );
    }),
  );

  it.effect("takes a settle that has less than the specification asks, and more", () =>
    Effect.gen(function* () {
      const { session } = yield* connected({
        namespaces: {
          "eip155:8453": { accounts: [`eip155:8453:${alice}`], methods: ["personal_sign"] },
          cosmos: {
            accounts: ["cosmos:cosmoshub-4:cosmos1t2uflqwqe0fsj0shcfkrvpukewcw40yjj6hdc0"],
          },
        },
        expiry: "soon" as never,
        controller: { metadata: { name: "Bare", icons: "none" }, unknown: true },
        sessionProperties: null,
        scopedProperties: [],
        more: { of: "it" },
      });
      assert.deepStrictEqual(session.peer, { name: "Bare", description: "", url: "", icons: [] });
      const { accounts, events, methods } = yield* session.get;
      assert.deepStrictEqual([accounts.length, methods, events], [1, ["personal_sign"], []]);
    }),
  );

  it.effect(
    "fails with `Unsupported` when no chain the app asked for is approved, and says so to the wallet",
    () =>
      Effect.gen(function* () {
        const { relay, service } = yield* app;
        const { approval, uri } = yield* service.connect();
        const proposal = yield* scan(relay, uri);
        const wallet = yield* proposal.approve({ namespaces: approving([137]) });
        const error = yield* Effect.flip(approval);
        assert(error._tag === "WalletConnectError");
        assert.strictEqual(error.reason._tag, "Unsupported");
        assert.include(error.message, "asked for 1, 8453, and got 137");
        // the wallet keeps no session the app does not have
        yield* told(wallet, { code: 5100, message: error.message });
        assert.deepStrictEqual(yield* service.sessions, []);
      }),
  );

  for (const [code, tag] of [
    [5000, "SignerRejected"],
    [5002, "SignerRejected"],
    [4001, "SignerRejected"],
    [5100, "WalletConnectError"],
    [undefined, "WalletConnectError"],
  ] as const) {
    it.effect(`fails with ${tag} when the wallet refuses with ${code ?? "no code"}`, () =>
      Effect.gen(function* () {
        const { relay, service } = yield* app;
        const codes = yield* shown(service);
        yield* Queue.take(codes);
        const { approval, uri } = yield* service.connect();
        yield* Queue.take(codes);
        const proposal = yield* scan(relay, uri);
        yield* proposal.reject({ ...(code === undefined ? {} : { code }), message: "No." });
        const error = yield* Effect.flip(approval);
        assert.strictEqual(error._tag, tag);
        if (error._tag === "WalletConnectError") {
          assert.strictEqual(error.reason._tag, "Unsupported");
          assert.include(error.message, "No.");
        }
        assert.isUndefined(yield* Queue.take(codes));
      }),
    );
  }

  it.effect("fails with `NoAnswer` when nobody scans the code in five minutes", () =>
    Effect.gen(function* () {
      const { service } = yield* app;
      const codes = yield* shown(service);
      yield* Queue.take(codes);
      const { approval } = yield* service.connect();
      yield* Queue.take(codes);
      const waiting = yield* Effect.forkChild(Effect.flip(approval));
      yield* TestClock.adjust("299 seconds");
      assert.strictEqual(yield* Queue.size(codes), 0);
      yield* TestClock.adjust("1 second");
      assert.isUndefined(yield* Queue.take(codes));
      // what a relay kept while this program was away is read before anything is said
      assert.isUndefined(waiting.pollUnsafe());
      yield* TestClock.adjust("5 seconds");
      const error = yield* Fiber.join(waiting);
      assert(error._tag === "WalletConnectError");
      assert.strictEqual(error.reason._tag, "NoAnswer");
      assert.include(error.message, "show a new one");
    }),
  );

  it.effect("is good for as long as `timeout` says, and the wallet knows when it is over", () =>
    Effect.gen(function* () {
      const { relay, service } = yield* app;
      const codes = yield* shown(service);
      yield* Queue.take(codes);
      const { approval, uri } = yield* service.connect({ timeout: "1 minute" });
      yield* Queue.take(codes);
      assert.include(uri, "expiryTimestamp=60&");
      assert.strictEqual((yield* scan(relay, uri)).params["expiryTimestamp"], 60);
      const waiting = yield* Effect.forkChild(Effect.flip(approval));
      yield* TestClock.adjust("1 minute");
      assert.isUndefined(yield* Queue.take(codes));
      yield* TestClock.adjust("5 seconds");
      const error = yield* Fiber.join(waiting);
      assert(error._tag === "WalletConnectError");
      assert.strictEqual(error.reason._tag, "NoAnswer");
      assert.strictEqual(
        error.message,
        "No wallet approved in the 60 seconds this code lasts: show a new one",
      );
      // the relay keeps a proposal for five minutes, and no longer
      const { uri: long } = yield* service.connect({ timeout: "1 hour" });
      assert.include(long, "expiryTimestamp=365&");
    }),
  );

  it.effect.each([0, 0n, -5, Number.NaN, "0 seconds", "120", "", { seconds: -1 }])(
    "takes no `timeout` of %o, as a configuration may have: nobody is asked",
    (given) =>
      Effect.gen(function* () {
        const { published, relay } = tap(yield* memory);
        const kept = yield* store;
        const timeout = given as "1 minute";
        const service = yield* start(relay, kept);
        const wrong = yield* start(relay, kept, { timeout });
        for (const connecting of [service.connect({ timeout }), wrong.connect()]) {
          const error = yield* Effect.flip(connecting);
          assert(error._tag === "WalletConnectError");
          assert.deepStrictEqual(error.reason, { _tag: "InvalidOption" });
          assert.match(
            error.message,
            /^`timeout` is a duration above zero, as "2 minutes" is, and .+ is not: no code was made$/,
          );
        }
        assert.deepStrictEqual(published, []);
        assert.isDefined(yield* wrong.connect({ timeout: "1 minute" }));
      }),
  );

  it.effect("is good for as long as the `timeout` of the layer says", () =>
    Effect.gen(function* () {
      const service = yield* start(yield* memory, yield* store, { timeout: "2 minutes" });
      assert.include((yield* service.connect()).uri, "expiryTimestamp=120&");
      const { uri } = yield* service.connect({ timeout: "1 minute" });
      assert.include(uri, "expiryTimestamp=60&");
      const { uri: least } = yield* service.connect({ timeout: "500 millis" });
      assert.include(least, "expiryTimestamp=1&");
    }),
  );

  it.effect("is hidden at its end, however long the relay took for it", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const slow: Relay.Relay["Service"] = {
        ...relay,
        publish: (message) => Effect.delay(relay.publish(message), "9 seconds"),
      };
      const service = yield* start(slow, yield* store);
      const codes = yield* shown(service);
      yield* Queue.take(codes);
      const connecting = yield* Effect.forkChild(service.connect({ timeout: "10 seconds" }));
      yield* TestClock.adjust("9 seconds");
      assert.include((yield* Fiber.join(connecting)).uri, "expiryTimestamp=10&");
      assert.isDefined(yield* Queue.take(codes));
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(yield* Queue.clear(codes), [undefined]);
    }),
  );

  it.effect("fails with `NoAnswer` when a wallet approves and does not say what", () =>
    Effect.gen(function* () {
      const { relay, service } = yield* app;
      const { approval, uri } = yield* service.connect();
      const codes = yield* shown(service);
      yield* Queue.take(codes);
      const proposal = yield* scan(relay, uri);
      yield* proposal.halfway;
      // the code is hidden as soon as a wallet has it
      assert.isUndefined(yield* Queue.take(codes));
      const waiting = yield* Effect.forkChild(Effect.flip(approval));
      yield* TestClock.adjust("1 minute");
      const error = yield* Fiber.join(waiting);
      assert(error._tag === "WalletConnectError");
      assert.strictEqual(error.reason._tag, "NoAnswer");
    }),
  );

  it.effect("interrupts what waits when the person closes the code: nothing failed", () =>
    Effect.gen(function* () {
      const { relay, service } = yield* app;
      const { approval, uri } = yield* service.connect();
      const codes = yield* shown(service);
      const waiting = yield* Effect.forkChild(approval, { startImmediately: true });
      const proposal = yield* scan(relay, uri);
      yield* (yield* Queue.take(codes))!.cancel;
      assert.isTrue(isInterrupted(yield* Fiber.await(waiting)));
      assert.isUndefined(yield* Queue.take(codes));
      // whoever asks later is told the same, and so is the wallet
      assert.isTrue(isInterrupted(yield* Effect.exit(approval)));
      yield* told(yield* proposal.approve({ namespaces: approving([1]) }), gaveUp);
    }),
  );

  it.effect("asks for what the layer says, or for something else this once", () =>
    Effect.gen(function* () {
      const { relay, service } = yield* app;
      const asked = (options?: WalletConnect.ConnectOptions) =>
        Effect.gen(function* () {
          const { uri } = yield* service.connect(options);
          const { optionalNamespaces } = (yield* scan(relay, uri)).params;
          return optionalNamespaces.eip155 as { chains: Array<string>; methods: Array<string> };
        });
      const usual = yield* asked();
      assert.deepStrictEqual(usual.chains, ["eip155:1", "eip155:8453"]);
      const other = yield* asked({ chains: [optimism] });
      assert.deepStrictEqual(other, { ...usual, chains: ["eip155:10"] });
      assert.deepStrictEqual(yield* asked(), usual);
      assert.deepStrictEqual((yield* asked({ methods: ["personal_sign"] })).methods, [
        "personal_sign",
      ]);
    }),
  );

  it.effect("asks for the methods and the properties its layer has", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const context = yield* Layer.build(
        WalletConnect.onRelay({
          metadata,
          chains: [optimism],
          methods: ["personal_sign"],
          sessionProperties: { expiry: "1 day" },
          scopedProperties: { "eip155:10": { paymaster: true } },
        }).pipe(
          Layer.provide(Layer.succeed(Relay.Relay)(relay)),
          Layer.provide(KeyValueStore.layerMemory),
        ),
      );
      const { uri } = yield* Effect.provideContext(WalletConnect.connect(), context);
      const { params } = yield* scan(relay, uri);
      assert.deepStrictEqual(params["optionalNamespaces"].eip155.chains, ["eip155:10"]);
      assert.deepStrictEqual(params["optionalNamespaces"].eip155.methods, ["personal_sign"]);
      assert.deepStrictEqual(params["sessionProperties"], { expiry: "1 day" });
      assert.deepStrictEqual(params["scopedProperties"], { "eip155:10": { paymaster: true } });
    }),
  );

  it.effect(
    "tells a wallet that approves a code that was given up: no session is left behind",
    () =>
      Effect.gen(function* () {
        const { relay, service, store } = yield* app;
        const { approval, uri } = yield* service.connect();
        const waiting = yield* Effect.forkChild(approval, { startImmediately: true });
        const proposal = yield* scan(relay, uri);
        yield* Fiber.interrupt(waiting);
        // the person was in the wallet meanwhile, and says yes four minutes later
        yield* TestClock.adjust("4 minutes");
        const wallet = yield* proposal.approve({ namespaces: approving([1]) });
        yield* told(wallet, gaveUp);
        assert.deepStrictEqual(yield* service.sessions, []);
        assert.deepStrictEqual(yield* Effect.orDie(store.keys), []);
        assert.isTrue(isInterrupted(yield* Effect.exit(approval)));
      }),
  );

  it.effect("closes a code that was given up in the wallet: nothing is left to say yes to", () =>
    Effect.gen(function* () {
      const { published, relay } = tap(yield* memory);
      const service = yield* start(relay, yield* store);
      const phone = yield* Phone.open(relay, yield* store);
      const { approval, uri } = yield* service.connect();
      const waiting = yield* Effect.forkChild(approval, { startImmediately: true });
      yield* phone.pair(uri);
      const proposal = yield* Phone.next(phone.proposals);
      yield* Fiber.interrupt(waiting);
      yield* proposal.over;
      assert.deepInclude(published.at(-1), { tag: 1000, ttl: 86_400, prompt: false });
      const error = yield* Effect.flip(proposal.approve({ chains, accounts: [Phone.alice] }));
      assert.strictEqual(error._tag, "WalletConnectError");
      assert.deepStrictEqual(yield* phone.sessions, []);
    }),
  );

  it.effect("says nothing to a wallet that approved when the code is closed after that", () =>
    Effect.gen(function* () {
      const { published, relay } = tap(yield* memory);
      const kept = yield* store;
      const service = yield* start(relay, kept);
      const codes = yield* shown(service);
      yield* Queue.take(codes);
      const { approval, uri } = yield* service.connect();
      const code = yield* Queue.take(codes);
      const wallet = yield* (yield* scan(relay, uri)).approve({ namespaces: approving([1]) });
      const session = yield* approval;
      yield* Effect.orDie(wallet.settled);
      const [before, records] = [published.length, yield* Effect.orDie(kept.keys)];
      yield* code!.cancel;
      yield* TestClock.adjust("1 minute");
      assert.lengthOf(published, before);
      assert.deepStrictEqual(yield* Effect.orDie(kept.keys), records);
      assert.deepStrictEqual(yield* service.sessions, [session]);
    }),
  );

  it.effect("closes it once the relay is back, when it was given up offline", () =>
    Effect.gen(function* () {
      const { flaky, relay, set } = yield* breaking;
      const service = yield* start(flaky, yield* store);
      const phone = yield* Phone.open(relay, yield* store);
      const { approval, uri } = yield* service.connect();
      const waiting = yield* Effect.forkChild(approval, { startImmediately: true });
      yield* phone.pair(uri);
      const proposal = yield* Phone.next(phone.proposals);
      yield* set(true);
      // the page does not wait for it
      yield* Fiber.interrupt(waiting);
      yield* TestClock.adjust("20 seconds");
      yield* set(false);
      const over = yield* Effect.forkChild(proposal.over);
      yield* TestClock.adjust("20 seconds");
      yield* Fiber.join(over);
    }),
  );

  describe("given up by a page, or a program, that is gone before the wallet knows", () => {
    /** A code that a phone reads, and that is given up on a page that ends at once. */
    const gone = (isAway: boolean) =>
      Effect.gen(function* () {
        const { flaky, relay, set } = yield* breaking;
        const kept = yield* store;
        const page = yield* Scope.make();
        const service = yield* Scope.provide(start(flaky, kept), page);
        const { approval, uri } = yield* service.connect();
        const waiting = yield* Effect.forkChild(approval, { startImmediately: true });
        const phone = yield* Phone.open(relay, yield* store);
        yield* phone.pair(uri);
        const proposal = yield* Phone.next(phone.proposals);
        const unaware = yield* scan(relay, uri);
        yield* set(isAway);
        yield* Fiber.interrupt(waiting);
        yield* Scope.close(page, Exit.void);
        yield* set(false);
        return { kept, phone, proposal, relay: flaky, unaware };
      });

    for (const isAway of [true, false]) {
      it.effect(`the next start tells it, with the network ${isAway ? "away" : "there"}`, () =>
        Effect.gen(function* () {
          const { kept, phone, proposal, relay } = yield* gone(isAway);
          const next = yield* start(relay, kept);
          yield* proposal.over;
          const error = yield* Effect.flip(proposal.approve({ chains, accounts: [Phone.alice] }));
          assert.strictEqual(error._tag, "WalletConnectError");
          // nothing of the code is left once its time is over
          yield* TestClock.adjust("6 minutes");
          assert.deepStrictEqual(yield* Effect.orDie(kept.keys), []);
          assert.deepStrictEqual([yield* next.sessions, yield* phone.sessions], [[], []]);
        }),
      );
    }

    it.effect("a wallet that says yes to the next page all the same has no session", () =>
      Effect.gen(function* () {
        const { kept, relay, unaware } = yield* gone(true);
        const next = yield* start(relay, kept);
        const wallet = yield* unaware.approve({ namespaces: approving([1]) });
        yield* told(wallet, gaveUp);
        assert.deepStrictEqual(yield* next.sessions, []);
        assert.deepStrictEqual(yield* Effect.orDie(kept.keys), []);
      }),
    );
  });

  it.effect("tells it too when the app gave up as it was starting to listen to the session", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const gate = yield* Deferred.make<void>();
      const joining = yield* Deferred.make<void>();
      let pairing = "";
      const slow: Relay.Relay["Service"] = {
        ...relay,
        subscribe: (topic, receive) =>
          topic === pairing || pairing === ""
            ? Effect.suspend(() => {
                pairing = topic;
                return relay.subscribe(topic, receive);
              })
            : Deferred.succeed(joining, undefined).pipe(
                Effect.andThen(Deferred.await(gate)),
                Effect.andThen(relay.subscribe(topic, receive)),
              ),
      };
      const service = yield* start(slow, yield* store);
      const { approval, uri } = yield* service.connect();
      const waiting = yield* Effect.forkChild(approval, { startImmediately: true });
      const wallet = yield* (yield* scan(relay, uri)).approve({ namespaces: approving([1]) });
      yield* Deferred.await(joining);
      yield* Fiber.interrupt(waiting);
      yield* Deferred.succeed(gate, undefined);
      yield* told(wallet, gaveUp);
      assert.deepStrictEqual(yield* service.sessions, []);
    }),
  );

  it.effect("ends the session when the app gave up as it was being written", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const gate = yield* Deferred.make<void>();
      const writing = yield* Deferred.make<void>();
      const service = yield* start(relay, {
        ...kept,
        set: (name: string, value: string | Uint8Array) =>
          name.startsWith("walletconnect/app/session/")
            ? Deferred.succeed(writing, undefined).pipe(
                Effect.andThen(Deferred.await(gate)),
                Effect.andThen(kept.set(name, value)),
              )
            : kept.set(name, value),
      });
      const { approval, uri } = yield* service.connect();
      const waiting = yield* Effect.forkChild(approval, { startImmediately: true });
      const wallet = yield* (yield* scan(relay, uri)).approve({ namespaces: approving([1]) });
      yield* Deferred.await(writing);
      yield* Fiber.interrupt(waiting);
      yield* Deferred.succeed(gate, undefined);
      yield* Effect.orDie(wallet.settled);
      assert.strictEqual((yield* Queue.take(wallet.inbox)).method, "wc_sessionDelete");
      yield* until(service, (sessions) => sessions.length === 0);
      assert.deepStrictEqual(yield* Effect.orDie(kept.keys), []);
    }),
  );

  it.effect("tells it too when the relay does not let the app listen to the session", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const refused = new Relay.Error({ reason: { _tag: "Refused" }, message: "no" });
      let topics = 0;
      const service = yield* start(
        {
          ...relay,
          subscribe: (topic, receive) =>
            Effect.suspend(() =>
              topics++ === 0 ? relay.subscribe(topic, receive) : Effect.fail(refused),
            ),
        },
        yield* store,
      );
      const { approval, uri } = yield* service.connect();
      const wallet = yield* (yield* scan(relay, uri)).approve({ namespaces: approving([1]) });
      assert.strictEqual(yield* Effect.flip(approval), refused);
      yield* told(wallet, { code: 6000, message: "User disconnected." });
    }),
  );

  it.effect("may be waited for twice: the last one that leaves gives the code up", () =>
    Effect.gen(function* () {
      const { relay, service } = yield* app;
      const { approval, uri } = yield* service.connect();
      const one = yield* Effect.forkChild(approval, { startImmediately: true });
      const other = yield* Effect.forkChild(approval, { startImmediately: true });
      yield* Fiber.interrupt(one);
      yield* (yield* scan(relay, uri)).approve({ namespaces: approving([1]) });
      const session = yield* Fiber.join(other);
      assert.strictEqual(yield* approval, session);

      const next = yield* service.connect();
      const both = yield* Effect.forkChild(
        Effect.all([next.approval, next.approval], { concurrency: "unbounded" }),
        { startImmediately: true },
      );
      yield* Fiber.interrupt(both);
      assert.isTrue(isInterrupted(yield* Effect.exit(next.approval)));
    }),
  );

  it.effect("says within 10 seconds that no code can be shown", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const service = yield* start({ ...relay, publish: () => Effect.never }, kept);
      const failing = yield* Effect.forkChild(Effect.flip(service.connect()));
      yield* Effect.yieldNow;
      yield* TestClock.adjust("10 seconds");
      const error = yield* Fiber.join(failing);
      assert.deepInclude(error, { _tag: "RelayError", reason: { _tag: "Unreachable" } });
      assert.include(error.message, "no code can be shown");
      assert.deepStrictEqual(yield* Effect.orDie(kept.keys), []);
    }),
  );

  it.effect("has no session with a wallet whose public key anybody can agree with", () =>
    Effect.gen(function* () {
      const { relay, service } = yield* app;
      const { approval, uri } = yield* service.connect();
      const key = keyOf(/symKey=(\w+)/.exec(uri)![1]!)!;
      const room = { topic: Keys.topicOf(key), key };
      const wallet = yield* Channel.make(relay);
      yield* wallet.listen(room, (request) =>
        Effect.orDie(
          wallet.answer(room, request, Result.succeed({ responderPublicKey: "00".repeat(32) })),
        ),
      );
      const error = yield* Effect.flip(approval);
      assert.deepInclude(error, { _tag: "WalletConnectError", reason: { _tag: "Unsupported" } });
      assert.include(error.message, "public key");
    }),
  );

  for (const [said, lasts] of [
    [3600, 3600],
    [30 * 86_400, 7 * 86_400],
    [undefined, 7 * 86_400],
  ] as const) {
    it.effect(`has a session that lasts ${lasts} seconds when the wallet says ${said}`, () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(1_800_000_000_000);
        const { session } = yield* connected({
          namespaces: approving([1]),
          expiry: (said === undefined ? undefined : 1_800_000_000 + said) as number,
        });
        const { expiresAt } = yield* session.get;
        assert.strictEqual(expiresAt.epochMilliseconds, (1_800_000_000 + lasts) * 1000);
      }),
    );
  }

  it.effect("refuses a session that is over already", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_800_000_000_000);
      const { relay, service } = yield* app;
      const { approval, uri } = yield* service.connect();
      const wallet = yield* (yield* scan(relay, uri)).approve({
        namespaces: approving([1]),
        expiry: 1_800_000_000 - 1,
      });
      const error = yield* Effect.flip(approval);
      assert.deepInclude(error, { _tag: "WalletConnectError", reason: { _tag: "Unsupported" } });
      yield* told(wallet, { code: 1005, message: error.message });
      assert.deepStrictEqual(yield* service.sessions, []);
    }),
  );

  it.effect("asks for every method that core sends to a wallet", () =>
    Effect.gen(function* () {
      const { proposal } = yield* connected();
      const asked: ReadonlyArray<string> = proposal.params["optionalNamespaces"].eip155.methods;
      const core = new URL("../../../core/src/", import.meta.url);
      const used = new Set<string>();
      for (const folder of ["signer/wallet/", "signer/", "wallets/connection/", "siwe/"]) {
        for (const file of readdirSync(new URL(folder, core))) {
          if (!file.endsWith(".ts")) continue;
          const text = readFileSync(new URL(folder + file, core), "utf8");
          if (!text.includes("namespaces/Wallet.ts")) continue;
          for (const [, name] of text.matchAll(/\bWallet\.([a-z]\w*)\(/g)) used.add(name!);
        }
      }
      const methods = [...used].flatMap((name) => {
        const definition = (Wallet as { readonly [name: string]: unknown })[name];
        return Predicate.hasProperty(definition, "method") ? [String(definition.method)] : [];
      });
      assert.isAbove(methods.length, 8);
      // the chain is the session's to say: no wallet is asked for it. A sign-in begins with
      // `wallet_connect`, which few wallets have, and does without it where there is none
      assert.deepStrictEqual(
        methods.filter((method) => !asked.includes(method)),
        ["eth_chainId", "wallet_connect"],
      );
    }),
  );

  it.effect("hides only its own code: a second one that is shown stays", () =>
    Effect.gen(function* () {
      const { service } = yield* app;
      const first = yield* service.connect();
      const second = yield* service.connect();
      const codes = yield* shown(service);
      const code = yield* Queue.take(codes);
      assert.strictEqual(code?.uri, second.uri);
      const waiting = yield* Effect.forkChild(first.approval, { startImmediately: true });
      yield* Fiber.interrupt(waiting);
      yield* code!.cancel;
      assert.isTrue(isInterrupted(yield* Effect.exit(second.approval)));
      assert.isUndefined(yield* Queue.take(codes));
    }),
  );

  it.effect("has the session in `changes` as soon as it is made", () =>
    Effect.gen(function* () {
      const { relay, service } = yield* app;
      const made = yield* Effect.forkChild(until(service, (sessions) => sessions.length === 1));
      const { uri } = yield* service.connect();
      const proposal = yield* scan(relay, uri);
      yield* proposal.approve({ namespaces: approving([1]) });
      yield* Fiber.join(made);
    }),
  );
});
