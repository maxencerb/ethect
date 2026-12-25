/**
 * On a phone the browser closes the page while the person is in the wallet. They come back to a new
 * page over the same store, which runs the program of the guide as it is written there.
 */
import { assert, describe, it } from "@effect/vitest";
import {
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Scope,
  Stream,
} from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import * as Connection from "@ethect/core/Connection";
import * as Wallets from "@ethect/core/Wallets";
import { WalletConnect } from "../../src/index.ts";
import { Relay } from "../../src/relay.ts";
import { base, chains, metadata, optimism, start, store } from "../harness/app.ts";
import { memory, requested, until } from "../harness/ask.ts";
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

  for (const [when, isAnswered] of [
    ["has it before the page is back", true],
    ["is slow to say what it approved", false],
  ] as const) {
    it.effect(`has the session when it had read that the wallet approved, which ${when}`, () =>
      Effect.gen(function* () {
        const near = yield* memory;
        const kept = yield* store;
        // as at a relay that is told what was read: it does not give it again
        const read = new Set<string>();
        let isGone = false;
        const forgetful: Relay.Relay["Service"] = {
          ...near,
          subscribe: (topic, receive) =>
            near.subscribe(topic, (message) =>
              Effect.suspend(() =>
                isGone || read.has(message.message)
                  ? Effect.void
                  : Effect.andThen(
                      receive(message),
                      Effect.sync(() => {
                        read.add(message.message);
                        // the page is killed here, before it hears what the wallet approved
                        isGone = message.tag === 1101;
                      }),
                    ),
              ),
            ),
        };
        const page = yield* Scope.make();
        const service = yield* Scope.provide(start(forgetful, kept), page);
        const { approval, uri } = yield* service.connect();
        yield* Effect.forkChild(Effect.exit(approval), { startImmediately: true });
        const { published, relay } = tap(near);
        const held = yield* Deferred.make<void>();
        const proposal = yield* scan(
          {
            ...relay,
            publish: (message) =>
              message.tag === 1102 && !isAnswered
                ? Effect.andThen(Deferred.await(held), relay.publish(message))
                : relay.publish(message),
          },
          uri,
        );
        const approves = yield* Effect.forkChild(proposal.approve(yes), {
          startImmediately: true,
        });
        yield* settled;
        assert.isTrue(isGone);
        yield* Scope.close(page, Exit.void);
        isGone = false;
        const next = yield* start(forgetful, kept);
        const codes: Array<string> = [];
        const running = yield* Effect.forkChild(timed(login(next, codes)), {
          startImmediately: true,
        });
        yield* settled;
        yield* Deferred.succeed(held, undefined);
        const wallet = yield* Fiber.join(approves);
        assert.strictEqual(given((yield* Fiber.join(running)).exit).topic, wallet.topic);
        assert.deepStrictEqual(codes, []);
        assert.isTrue(yield* Effect.orDie(wallet.settled));
        assert.isNotEmpty(published);
      }),
    );
  }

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

  it.effect("goes on with the older code when it is approved after the new one is shown", () =>
    Effect.gen(function* () {
      const { close, kept, near, proposal, relay } = yield* killed();
      yield* close;
      const { published, relay: tapped } = tap(relay);
      const service = yield* start(tapped, kept);
      const codes: Array<string> = [];
      const running = yield* Effect.forkChild(timed(login(service, codes)), {
        startImmediately: true,
      });
      while (codes.length === 0) yield* settled;
      const unused = yield* Effect.forkChild(scan(near, codes[0]!), { startImmediately: true });
      const wallet = yield* proposal.approve(yes);
      const session = given((yield* Fiber.join(running)).exit);
      assert.strictEqual(session.topic, wallet.topic);
      assert.deepStrictEqual(yield* service.sessions, [session]);
      // the new code is given up: it is hidden, and a wallet that approves it has no session
      const shown = yield* Stream.runHead(service.code);
      assert.isTrue(Option.isNone(Option.getOrThrow(shown)));
      assert.include(
        published.map(({ tag }) => tag),
        1000,
      );
      const late = yield* (yield* Fiber.join(unused)).approve(yes);
      yield* timed(Effect.sleep("1 second"));
      assert.deepStrictEqual(yield* service.sessions, [session]);
      assert.notStrictEqual(late.topic, session.topic);
      const names = (yield* Effect.orDie(kept.keys)).filter((name) => name.includes("/session/"));
      assert.lengthOf(names, 1);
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

  it.effect(
    "keeps its own code when the older one is approved on a chain it does not ask for",
    () =>
      Effect.gen(function* () {
        const { close, open, proposal } = yield* killed();
        yield* close;
        const service = yield* open;
        yield* timed(service.sessions);
        const connecting = yield* timed(service.connect({ chains: [optimism] }));
        const { approval } = given(connecting.exit);
        const waiting = yield* Effect.forkChild(approval, { startImmediately: true });
        const wallet = yield* proposal.approve(yes);
        yield* timed(Effect.sleep("1 second"));
        assert.isUndefined(waiting.pollUnsafe());
        assert.strictEqual((yield* service.sessions)[0]?.topic, wallet.topic);
      }),
  );

  it.effect("asks for another wallet when that session was there before", () =>
    Effect.gen(function* () {
      const { close, open, proposal } = yield* killed();
      yield* close;
      const wallet = yield* proposal.approve(yes);
      const service = yield* open;
      const { exit } = yield* timed(service.sessions);
      assert.strictEqual(given(exit)[0]?.topic, wallet.topic);
      const { approval } = given((yield* timed(service.connect())).exit);
      const waiting = yield* Effect.forkChild(approval, { startImmediately: true });
      yield* timed(Effect.sleep("1 second"));
      assert.isUndefined(waiting.pollUnsafe());
    }),
  );

  it.effect("starts it on the chain the new page asks for, when it was approved there", () =>
    Effect.gen(function* () {
      const { close, open, proposal } = yield* killed();
      yield* close;
      const service = yield* open;
      yield* timed(service.sessions);
      const { approval } = given((yield* timed(service.connect({ chains: [base] }))).exit);
      yield* proposal.approve(yes);
      const session = given((yield* timed(approval)).exit);
      const chain = yield* Effect.orDie(requested(session, { method: "eth_chainId" }));
      assert.strictEqual(chain, "0x2105");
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

describe("an approval that nobody waits for any more", () => {
  it.effect("leaves the session alone when the list has it already", () =>
    Effect.gen(function* () {
      const { relay } = yield* far;
      const service = yield* start(relay, yield* store);
      const connecting = yield* timed(service.connect());
      const { approval, uri } = given(connecting.exit);
      // what a person who had to guess writes: whichever comes first
      const listed = service.changes.pipe(
        Stream.filter((sessions) => sessions.length > 0),
        Stream.runHead,
        Effect.flatMap(Effect.fromOption),
        Effect.map(([session]) => session!),
      );
      const racing = yield* Effect.forkChild(
        timed(Effect.raceFirst(Effect.orDie(approval), Effect.orDie(listed))),
        { startImmediately: true },
      );
      const scanning = yield* Effect.forkChild(
        Effect.flatMap(scan(relay, uri), (proposal) => proposal.approve(yes)),
        { startImmediately: true },
      );
      const session = given((yield* Fiber.join(racing)).exit);
      const wallet = yield* Fiber.join(scanning);
      yield* timed(Effect.sleep("1 second"));
      assert.strictEqual(session.topic, wallet.topic);
      assert.deepStrictEqual(yield* service.sessions, [session]);
      assert.lengthOf((yield* session.get).accounts, 2);
      // whoever waits for it later has it too
      assert.strictEqual(yield* approval, session);
    }),
  );
});

describe("through `Connection`", () => {
  /** The wallets of a page, and its connection: what a button does. */
  const page = (
    relay: Relay.Relay["Service"],
    kept: KeyValueStore.KeyValueStore,
    initial: Connection.State = { _tag: "Disconnected" },
  ) =>
    Layer.build(
      Connection.layer({ initial }).pipe(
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

  it.effect("is connected without a click, when the cookie says that it was connecting", () =>
    Effect.gen(function* () {
      const { close, kept, proposal, relay } = yield* killed();
      yield* close;
      yield* proposal.approve(yes);
      const context = yield* page(relay, kept, { _tag: "Disconnected", asked: WalletConnect.id });
      const { exit, took } = yield* timed(Effect.provideContext(Connection.reconnect, context));
      assert.deepInclude(given(exit), { _tag: "Connected", accounts: [Phone.alice] });
      assert.isAtMost(took, 1000);
    }),
  );

  it.effect("goes on with the older code when it is approved after the new one is shown", () =>
    Effect.gen(function* () {
      const { close, kept, proposal, relay } = yield* killed();
      yield* close;
      const context = yield* page(relay, kept);
      const connecting = yield* Effect.forkChild(timed(Effect.provideContext(connect, context)), {
        startImmediately: true,
      });
      yield* Context.get(context, WalletConnect.WalletConnect).code.pipe(
        Stream.filter(({ _tag }) => _tag === "Some"),
        Stream.runHead,
      );
      yield* proposal.approve(yes);
      const { exit } = yield* Fiber.join(connecting);
      assert.deepInclude(given(exit), { _tag: "Connected", accounts: [Phone.alice] });
    }),
  );
});
