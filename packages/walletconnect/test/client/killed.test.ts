/**
 * On a phone the browser closes the page while the person is in the wallet. They come back to a new
 * page over the same store, which runs the program of the guide as it is written there.
 */
import { assert, describe, it } from "@effect/vitest";
import { Cause, Clock, Context, Deferred, Effect, Exit, Fiber, Layer, Scope, Stream } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import * as Connection from "@ethect/core/Connection";
import * as Wallets from "@ethect/core/Wallets";
import { WalletConnect } from "../../src/index.ts";
import { Relay } from "../../src/relay.ts";
import { chains, metadata, start, store } from "../harness/app.ts";
import { memory, until } from "../harness/ask.ts";
import { settled } from "../harness/clock.ts";
import * as Phone from "../harness/phone.ts";
import { tap } from "../harness/tap.ts";
import { approving, scan } from "../harness/wallet.ts";

type Service = WalletConnect.WalletConnect["Service"];

/** A relay that is some way off: what it is asked takes 100 milliseconds. `trips` counts it. */
const far = Effect.map(memory, (relay) => {
  const trips: Array<string> = [];
  const trip = (name: string) =>
    Effect.andThen(
      Effect.sync(() => void trips.push(name)),
      Effect.sleep("100 millis"),
    );
  const slow: Relay.Relay["Service"] = {
    ...relay,
    publish: (message) => Effect.andThen(trip("publish"), relay.publish(message)),
    subscribe: (topic, receive) =>
      Effect.andThen(trip("subscribe"), relay.subscribe(topic, receive)),
    refresh: (topic) => Effect.andThen(trip("refresh"), relay.refresh(topic)),
  };
  return { near: relay, relay: slow, trips };
});

/** The program of the guide. */
const login = (service: Service, codes: Array<string>) =>
  Effect.gen(function* () {
    const [last] = yield* service.sessions;
    if (last !== undefined) return last;
    const { approval, uri } = yield* service.connect();
    codes.push(uri);
    return yield* approval;
  });

/** Runs a program to its end, and says how long it took on the clock of the test: 10 seconds at most. */
const timed = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const before = yield* Clock.currentTimeMillis;
    const running = yield* Effect.forkChild(Effect.exit(work), { startImmediately: true });
    for (let steps = 0; steps < 100; steps++) {
      yield* settled;
      if (running.pollUnsafe() !== undefined) break;
      yield* TestClock.adjust("100 millis");
    }
    const took = (yield* Clock.currentTimeMillis) - before;
    if (running.pollUnsafe() === undefined) return assert.fail("it does not end");
    return { exit: yield* Fiber.join(running), took };
  });

const given = <A, E>(exit: Exit.Exit<A, E>) =>
  Exit.isSuccess(exit) ? exit.value : assert.fail(Cause.pretty(exit.cause));

/** A page that is killed with its code on screen, and the wallet that read the code. */
const killed = (options: { readonly timeout?: "1 minute" } = {}) =>
  Effect.gen(function* () {
    const { near, relay, trips } = yield* far;
    const kept = yield* store;
    const page = yield* Scope.make();
    const service = yield* Scope.provide(start(near, kept), page);
    const { approval, uri } = yield* service.connect(options);
    const waiting = yield* Effect.forkChild(Effect.exit(approval), { startImmediately: true });
    const proposal = yield* scan(near, uri);
    return {
      kept,
      near,
      relay,
      trips,
      proposal,
      waiting,
      close: Scope.close(page, Exit.void),
      open: start(relay, kept),
    };
  });

const yes = { namespaces: approving([1, 8453]) };

describe("a page killed with its code on screen", () => {
  it.effect("comes back with the session, when the wallet approved meanwhile: no code", () =>
    Effect.gen(function* () {
      const { close, open, proposal } = yield* killed();
      yield* close;
      const wallet = yield* proposal.approve(yes);
      const codes: Array<string> = [];
      const { exit, took } = yield* timed(login(yield* open, codes));
      assert.strictEqual(given(exit).topic, wallet.topic);
      assert.deepStrictEqual(codes, []);
      assert.isAtMost(took, 500);
      assert.isTrue(yield* Effect.orDie(wallet.settled));
    }),
  );

  it.effect("has it all the same when the time of the code went by before they came back", () =>
    Effect.gen(function* () {
      const { close, open, proposal } = yield* killed({ timeout: "1 minute" });
      yield* close;
      const wallet = yield* proposal.approve(yes);
      yield* TestClock.adjust("2 minutes");
      const codes: Array<string> = [];
      const { exit } = yield* timed(login(yield* open, codes));
      assert.strictEqual(given(exit).topic, wallet.topic);
      assert.deepStrictEqual(codes, []);
    }),
  );

  it.effect("shows a code after two trips when no wallet approved, and asks once", () =>
    Effect.gen(function* () {
      const { close, open, trips } = yield* killed();
      yield* close;
      const service = yield* open;
      const first = yield* timed(service.sessions);
      assert.deepStrictEqual([given(first.exit), first.took], [[], 200]);
      assert.deepStrictEqual(trips, ["subscribe", "refresh"]);
      const next = yield* timed(service.sessions);
      assert.strictEqual(next.took, 0);
      assert.lengthOf(trips, 2);
    }),
  );

  it.effect("shows a code when the wallet refused", () =>
    Effect.gen(function* () {
      const { close, open, proposal } = yield* killed();
      yield* close;
      yield* proposal.reject({ code: 5000, message: "No." });
      const { exit, took } = yield* timed((yield* open).sessions);
      assert.deepStrictEqual(given(exit), []);
      assert.isAtMost(took, 300);
    }),
  );

  it.effect("waits for nothing when the page gave the code up", () =>
    Effect.gen(function* () {
      const { close, open, waiting } = yield* killed();
      yield* Fiber.interrupt(waiting);
      yield* close;
      const { exit, took } = yield* timed((yield* open).sessions);
      assert.deepStrictEqual([given(exit), took], [[], 0]);
    }),
  );

  it.effect(
    "waits 5 seconds at most for a relay that says nothing, and has the session later",
    () =>
      Effect.gen(function* () {
        const { close, kept, near, proposal } = yield* killed();
        yield* close;
        const wallet = yield* proposal.approve(yes);
        const back = yield* Deferred.make<void>();
        const silent: Relay.Relay["Service"] = {
          ...near,
          subscribe: (topic, receive) =>
            Effect.andThen(Deferred.await(back), near.subscribe(topic, receive)),
        };
        const service = yield* start(silent, kept);
        const { exit, took } = yield* timed(service.sessions);
        assert.deepStrictEqual([given(exit), took], [[], 5000]);
        yield* Deferred.succeed(back, undefined);
        yield* until(service, (sessions) => sessions[0]?.topic === wallet.topic);
      }),
  );

  it.effect("waits for nothing when the relay refuses", () =>
    Effect.gen(function* () {
      const { close, kept, near } = yield* killed();
      yield* close;
      const no = new Relay.Error({ reason: { _tag: "ProjectId" }, message: "no" });
      const service = yield* start({ ...near, subscribe: () => Effect.fail(no) }, kept);
      const { took } = yield* timed(service.sessions);
      assert.strictEqual(took, 0);
    }),
  );

  it.effect("leaves the code to a tab that still shows it, and waits for none of it", () =>
    Effect.gen(function* () {
      const { open, proposal, trips, waiting } = yield* killed();
      const service = yield* open;
      const { exit, took } = yield* timed(service.sessions);
      assert.deepStrictEqual([given(exit), took, trips], [[], 0, []]);
      const wallet = yield* proposal.approve(yes);
      assert.strictEqual(given(yield* Fiber.join(waiting)).topic, wallet.topic);
      assert.strictEqual((yield* service.sessions)[0]?.topic, wallet.topic);
    }),
  );

  it.effect("has the session a slow store has, and does not end it for its code", () =>
    Effect.gen(function* () {
      const near = yield* memory;
      const kept = yield* store;
      const page = yield* Scope.make();
      // killed once the session is kept, and before its code is removed
      const service = yield* Scope.provide(
        start(near, { ...kept, remove: () => Effect.void }),
        page,
      );
      const { approval, uri } = yield* service.connect();
      const wallet = yield* (yield* scan(near, uri)).approve(yes);
      yield* approval;
      yield* Effect.orDie(wallet.settled);
      yield* Scope.close(page, Exit.void);
      const { published, relay } = tap({
        ...near,
        // what was read is not given again
        subscribe: (topic, receive) =>
          near.subscribe(topic, (message) =>
            message.tag === 1102 ? Effect.void : receive(message),
          ),
      });
      const next = yield* start(relay, {
        ...kept,
        get: (name) =>
          name.includes("/session/") ? Effect.delay(kept.get(name), "1 second") : kept.get(name),
      });
      yield* timed(Effect.sleep("5 seconds"));
      yield* TestClock.adjust("2 minutes");
      yield* settled;
      assert.strictEqual((yield* next.sessions)[0]?.topic, wallet.topic);
      assert.deepStrictEqual(published, []);
    }),
  );

  for (const [when, waits] of [
    ["while it waits", settled],
    ["as soon as it is made", Effect.void],
  ] as const) {
    it.effect(`does not keep who asks waiting when its layer is closed ${when}`, () =>
      Effect.gen(function* () {
        const { close, kept, near } = yield* killed();
        yield* close;
        const page = yield* Scope.make();
        const silent = { ...near, subscribe: () => Effect.never };
        const service = yield* Scope.provide(start(silent, kept), page);
        const asking = yield* Effect.forkChild(Effect.flip(service.sessions));
        yield* waits;
        yield* Scope.close(page, Exit.void);
        yield* settled;
        assert.strictEqual((yield* Fiber.join(asking)).reason._tag, "Closed");
      }),
    );
  }
});

describe("a page load with no code of an earlier page", () => {
  it.effect("asks the relay nothing, and waits for nothing", () =>
    Effect.gen(function* () {
      const { relay, trips } = yield* far;
      const service = yield* start(relay, yield* store);
      const { exit, took } = yield* timed(service.sessions);
      assert.deepStrictEqual([given(exit), took, trips], [[], 0, []]);
    }),
  );

  it.effect("listens to its sessions, as before, and to nothing more", () =>
    Effect.gen(function* () {
      const { close, kept, near, proposal, relay, trips, waiting } = yield* killed();
      const wallet = yield* proposal.approve(yes);
      given(yield* Fiber.join(waiting));
      yield* Effect.orDie(wallet.settled);
      yield* settled;
      yield* close;
      assert.lengthOf(yield* Effect.orDie(kept.keys), 1);
      const { exit, took } = yield* timed((yield* start(relay, kept)).sessions);
      assert.strictEqual(given(exit)[0]?.topic, wallet.topic);
      assert.deepStrictEqual([took, trips], [0, ["subscribe"]]);
      assert.isDefined(near);
    }),
  );
});

describe("through `Connection`", () => {
  /** The wallets of a page, and its connection: what a button does. */
  const page = (relay: Relay.Relay["Service"], kept: KeyValueStore.KeyValueStore) =>
    Layer.build(
      Connection.layer({ initial: { _tag: "Disconnected" } }).pipe(
        Layer.provideMerge(WalletConnect.wallets),
        Layer.provideMerge(WalletConnect.onRelay({ metadata, chains })),
        Layer.provide(Layer.succeed(Relay.Relay)(relay)),
        Layer.provide(Layer.succeed(KeyValueStore.KeyValueStore)(kept)),
      ),
    );
  const connect = Effect.flatMap(Wallets.get, ([wallet]) => Connection.connect(wallet!));

  it.effect("is connected with no code, once the wallet approved the one of the page before", () =>
    Effect.gen(function* () {
      const { close, kept, proposal, relay } = yield* killed();
      yield* close;
      yield* proposal.approve(yes);
      const context = yield* page(relay, kept);
      const codes: Array<string> = [];
      yield* Context.get(context, WalletConnect.WalletConnect).code.pipe(
        Stream.runForEach((code) =>
          Effect.sync(() => void (code._tag === "Some" && codes.push(code.value.uri))),
        ),
        Effect.forkScoped,
      );
      const { exit } = yield* timed(Effect.provideContext(connect, context));
      assert.deepInclude(given(exit), { _tag: "Connected", accounts: [Phone.alice] });
      assert.deepStrictEqual(codes, []);
    }),
  );
});
