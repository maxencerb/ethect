import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Layer, Logger, Option, Queue, Scope, Stream } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import * as Wallets from "@ethect/core/Wallets";
import { tolerant } from "../../src/client/store.ts";
import * as Channel from "../../src/protocol/channel.ts";
import * as Envelope from "../../src/protocol/envelope.ts";
import * as Messages from "../../src/protocol/messages.ts";
import type { Relay } from "../../src/relay.ts";
import { connected, start, store } from "../harness/app.ts";
import { memory, requested, until } from "../harness/ask.ts";
import { settled } from "../harness/clock.ts";
import * as Page from "../harness/page.ts";
import { opened, tap } from "../harness/tap.ts";
import { alice, approving, bob, scan } from "../harness/wallet.ts";

/** An app that can be closed: a page, until it is left. */
const page = (relay: Relay.Relay["Service"], kept: KeyValueStore.KeyValueStore) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const service = yield* Scope.provide(start(relay, kept), scope);
    return { service, close: Scope.close(scope, Exit.void) };
  });

/** A session with an app that can be closed. */
const visited = Effect.gen(function* () {
  const relay = yield* memory;
  const kept = yield* store;
  const first = yield* page(relay, kept);
  const { approval, uri } = yield* first.service.connect();
  const proposal = yield* scan(relay, uri);
  const wallet = yield* proposal.approve({ namespaces: approving([1, 8453]) });
  const session = yield* approval;
  yield* Effect.orDie(wallet.settled);
  return { relay, kept, first, wallet, session };
});

/** Lets the other fibers run until `condition` holds. */
const waitFor = (condition: Effect.Effect<boolean>) =>
  Effect.repeat(Effect.andThen(Effect.yieldNow, condition), { until: (holds) => holds });

const refused = (method: "get" | "set" | "keys" | "remove") =>
  Effect.fail(new KeyValueStore.KeyValueStoreError({ method, message: "no" }));

describe("a session after a reload", () => {
  it.effect("is there, on the chain it was on, and asks the wallet as before", () =>
    Effect.gen(function* () {
      const { first, kept, relay, session, wallet } = yield* visited;
      yield* Effect.orDie(
        requested(session, {
          method: "wallet_switchEthereumChain",
          params: [{ chainId: "0x2105" }],
        }),
      );
      yield* first.close;
      const { service } = yield* page(relay, kept);
      const [again] = yield* service.sessions;
      assert.strictEqual(again?.topic, session.topic);
      assert.deepStrictEqual(again?.peer, session.peer);
      assert.strictEqual(
        yield* Effect.orDie(requested(again!, { method: "eth_chainId" })),
        "0x2105",
      );
      const signing = yield* Effect.forkChild(
        requested(again!, { method: "personal_sign", params: ["0x", alice] }),
      );
      yield* (yield* wallet.next).succeed("0x12");
      assert.strictEqual(yield* Effect.orDie(Fiber.join(signing)), "0x12");
    }),
  );

  it.effect("has what the wallet said while the page was closed", () =>
    Effect.gen(function* () {
      const { first, kept, relay, wallet } = yield* visited;
      yield* first.close;
      const updated = yield* Effect.forkChild(
        wallet.ask("wc_sessionUpdate", { namespaces: approving([10]) }),
      );
      const { service } = yield* page(relay, kept);
      yield* Effect.orDie(Fiber.join(updated));
      const [session] = yield* service.sessions;
      assert.deepStrictEqual(
        (yield* session!.get).accounts.map(({ chainId }) => chainId),
        [10],
      );
    }),
  );

  it.effect("is gone when the wallet ended it while the page was closed", () =>
    Effect.gen(function* () {
      const { first, kept, relay, wallet } = yield* visited;
      yield* first.close;
      yield* Effect.forkChild(wallet.ask("wc_sessionDelete", { code: 6000, message: "" }), {
        startImmediately: true,
      });
      yield* Effect.yieldNow;
      const { service } = yield* page(relay, kept);
      yield* until(service, (sessions) => sessions.length === 0);
      // the page knows first, and what is kept goes next
      yield* waitFor(Effect.map(Effect.orDie(kept.keys), (keys) => keys.length === 0));
    }),
  );

  it.effect("is gone once its time is over", () =>
    Effect.gen(function* () {
      const { first, kept, relay } = yield* visited;
      yield* first.close;
      yield* TestClock.adjust("7 days");
      const { service } = yield* page(relay, kept);
      assert.deepStrictEqual(yield* service.sessions, []);
      assert.deepStrictEqual(yield* Effect.orDie(kept.keys), []);
    }),
  );

  it.effect("says what to do when the identity it was made under is lost", () =>
    Effect.gen(function* () {
      const { first, kept, relay } = yield* visited;
      yield* first.close;
      const { service } = yield* page({ ...relay, id: Effect.succeed("another") }, kept);
      const [session] = yield* service.sessions;
      const error = yield* Effect.flip(requested(session!, { method: "personal_sign" }));
      assert.strictEqual(error.code, 4900);
      assert.include(error.message, "another identity at the relay");
      assert.include(error.message, "disconnect this session, and connect again");
      // and it can be ended all the same
      yield* session!.disconnect;
      assert.deepStrictEqual(yield* service.sessions, []);
    }),
  );
});

describe("a page that is closed while the person is in the wallet", () => {
  it.effect("has the session at its next start", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const first = yield* page(relay, kept);
      const { approval, uri } = yield* first.service.connect();
      const waiting = yield* Effect.forkChild(Effect.flip(approval));
      const proposal = yield* scan(relay, uri);
      yield* first.close;
      assert.deepInclude(yield* Fiber.join(waiting), { reason: { _tag: "Closed" } });
      const wallet = yield* proposal.approve({ namespaces: approving([8453]) });

      const { service } = yield* page(relay, kept);
      yield* until(service, (sessions) => sessions.length === 1);
      assert.isTrue(yield* Effect.orDie(wallet.settled));
      const [session] = yield* service.sessions;
      assert.strictEqual(session?.topic, wallet.topic);
      const signing = yield* Effect.forkChild(requested(session!, { method: "personal_sign" }));
      yield* (yield* wallet.next).succeed("0x12");
      assert.strictEqual(yield* Effect.orDie(Fiber.join(signing)), "0x12");
      // the code is not kept any longer: it has the key of its topic
      yield* waitFor(Effect.map(Effect.orDie(kept.keys), (keys) => keys.length === 1));
    }),
  );

  it.effect("leaves the code to the tab that shows it, for as long as that one is there", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const first = yield* page(relay, kept);
      const { approval, uri } = yield* first.service.connect();
      const { service } = yield* page(relay, kept);
      const wallet = yield* (yield* scan(relay, uri)).approve({ namespaces: approving([1]) });
      const session = yield* approval;
      yield* Effect.orDie(wallet.settled);
      assert.deepStrictEqual(
        (yield* service.sessions).map(({ topic }) => topic),
        [session.topic],
      );
      yield* Effect.orDie(wallet.ask("wc_sessionPing", {}));
      assert.strictEqual(yield* Queue.size(wallet.inbox), 0);
    }),
  );

  it.effect("forgets a code whose time is over", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const first = yield* page(relay, kept);
      yield* first.service.connect();
      yield* first.close;
      assert.strictEqual((yield* Effect.orDie(kept.keys)).length, 1);
      yield* TestClock.adjust("5 minutes");
      yield* page(relay, kept);
      yield* waitFor(Effect.map(Effect.orDie(kept.keys), (keys) => keys.length === 0));
    }),
  );
});

describe("a layer that is closed", () => {
  it.effect("ends what waits, and says so to every call after", () =>
    Effect.gen(function* () {
      const { first, session, wallet } = yield* visited;
      const ask = (method: string) => Effect.flip(requested(session, { method }));
      const signing = yield* Effect.forkChild(ask("personal_sign"));
      yield* wallet.next;
      yield* first.close;
      const lost = yield* Fiber.join(signing);
      assert.strictEqual(lost.code, 4900);
      assert.include(lost.message, "layer was closed before the wallet answered personal_sign");
      assert.include(lost.message, "The wallet may have it: look in it first");
      for (const method of ["personal_sign", "eth_accounts", "eth_chainId"]) {
        const late = yield* ask(method);
        assert.deepStrictEqual(
          [late.code, late.data],
          [4900, { _tag: "WalletConnectError", reason: { _tag: "Closed" }, sent: false }],
        );
        assert.include(late.message, "keep the layer open with a ManagedRuntime");
      }
      const connecting = yield* Effect.flip(first.service.connect());
      assert.strictEqual(connecting.reason._tag, "Closed");
      assert.strictEqual((yield* Effect.flip(first.service.sessions)).reason._tag, "Closed");
      // the session is there for the next start
      assert.strictEqual(yield* Queue.size(wallet.inbox), 0);
    }),
  );
});

describe("a message", () => {
  it.effect("whose id is no whole number is refused, and the session still reads", () =>
    Effect.gen(function* () {
      const { first, kept, relay, session, wallet } = yield* visited;
      const channel = yield* Channel.make(relay);
      yield* channel.listen(wallet.room, () => Effect.void);
      const say = (id: string, method: string, params: object) =>
        Effect.gen(function* () {
          const text = Messages.request(id, method, params)!;
          const message = yield* Envelope.seal(wallet.room.key, text);
          const answer = yield* Effect.forkChild(
            Effect.flip(channel.expect(wallet.room, id as never, 300_000, 300)),
            { startImmediately: true },
          );
          yield* relay.publish({ topic: wallet.topic, message, tag: 1104, ttl: 300 });
          return yield* Fiber.join(answer);
        });
      const update = { namespaces: approving([1]) };
      assert.strictEqual((yield* say("a-uuid", "wc_sessionUpdate", update)).code, 1003);
      assert.strictEqual((yield* say("a-uuid-2", "wc_sessionExtend", {})).code, 1004);
      assert.strictEqual((yield* session.get).accounts.length, 2);
      yield* first.close;
      assert.strictEqual((yield* (yield* page(relay, kept)).service.sessions).length, 1);
    }),
  );

  it.effect("that is late is refused when it is an update, and passed over when it extends", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_800_000_000_000);
      const { session, relay, wallet } = yield* visited;
      const channel = yield* Channel.make(relay);
      yield* channel.listen(wallet.room, () => Effect.void);
      const early = yield* channel.nextId;
      const until = Effect.map(session.get, ({ expiresAt }) => expiresAt.epochMilliseconds);
      const say = (id: number, method: string, params: object) =>
        Effect.flatten(channel.ask(wallet.room, method, params, { id })).pipe(
          Effect.match({
            onFailure: (error) => (error._tag === "Refusal" ? error.code : error.reason),
            onSuccess: (result) => result,
          }),
        );
      const latest = yield* channel.nextId;
      const next = { namespaces: approving([10]) };
      assert.isTrue(yield* say(latest, "wc_sessionUpdate", next));
      assert.strictEqual(
        yield* say(early, "wc_sessionUpdate", { namespaces: approving([1]) }),
        1003,
      );
      assert.deepStrictEqual(
        (yield* session.get).accounts.map(({ chainId }) => chainId),
        [10],
      );

      const before = yield* until;
      yield* TestClock.adjust("1 day");
      const extension = yield* channel.nextId;
      // as long as it is asked, seven days at most
      const month = 1_800_000_000 + 30 * 86_400;
      assert.isTrue(yield* say(extension, "wc_sessionExtend", { expiry: month }));
      const after = yield* until;
      assert.strictEqual(after - before, 86_400_000);
      yield* TestClock.adjust("1 day");
      // the same one again, which a relay may give at any time: answered, and nothing more
      assert.isTrue(yield* say(extension, "wc_sessionExtend", { expiry: month }));
      assert.strictEqual(yield* until, after);
    }),
  );

  it.effect("that comes twice counts once, and one that is late is passed over", () =>
    Effect.gen(function* () {
      const tapped = tap(yield* memory);
      const service = yield* start(tapped.relay, yield* store);
      const { approval, uri } = yield* service.connect();
      const proposal = yield* scan(tapped.relay, uri);
      const wallet = yield* proposal.approve({ namespaces: approving([1, 8453]) });
      const session = yield* approval;
      yield* Effect.orDie(wallet.settled);
      const answers = () =>
        tapped.published.filter((message) => opened(wallet.room.key, message)?.result).length;
      const events: Array<unknown> = [];
      session.on("chainChanged", (chain: unknown) => events.push(chain));
      const ping = Effect.orDie(wallet.ask("wc_sessionPing", {}));
      const chainOf = Effect.orDie(requested(session, { method: "eth_chainId" }));

      yield* wallet.event("chainChanged", 8453, "eip155:8453");
      const early = tapped.published.at(-1)!;
      yield* wallet.event("chainChanged", 1);
      yield* tapped.relay.publish(early);
      yield* ping;
      assert.strictEqual(yield* chainOf, "0x1");
      assert.deepStrictEqual(events, ["0x2105", "0x1"]);

      // an update the relay gives again, sealed anew by a wallet that did not hear the answer
      yield* Effect.orDie(wallet.ask("wc_sessionUpdate", { namespaces: approving([1]) }));
      const before = answers();
      const sent = tapped.published.findLast(
        (message) => opened(wallet.room.key, message)?.method === "wc_sessionUpdate",
      )!;
      const text = Envelope.open(wallet.room.key, sent.message)!;
      const message = yield* Envelope.seal(wallet.room.key, text);
      yield* tapped.relay.publish({ ...sent, message });
      yield* ping;
      // to it, and to the ping
      assert.strictEqual(answers(), before + 2);
    }),
  );

  it.effect("that is not of the wallet changes nothing", () =>
    Effect.gen(function* () {
      const { relay, service, session, wallet } = yield* connected();
      yield* relay.publish({
        topic: wallet.topic,
        message: "bm90IHNlYWxlZA==",
        tag: 1112,
        ttl: 300,
      });
      yield* relay.publish({ topic: wallet.topic, message: "", tag: 0, ttl: 300 });
      yield* Effect.orDie(wallet.ask("wc_sessionPing", {}));
      assert.deepStrictEqual(yield* service.sessions, [session]);
    }),
  );
});

describe("a session in a tab that heard nothing", () => {
  it.effect("does not write what it knew over what another tab heard", () =>
    Effect.gen(function* () {
      const { first, kept, relay, session, wallet } = yield* visited;
      const deaf = yield* page({ ...relay, subscribe: () => Effect.void }, kept);
      const [other] = yield* deaf.service.sessions;
      // the wallet takes alice away, and approves bob
      yield* Effect.orDie(
        wallet.ask("wc_sessionUpdate", { namespaces: approving([1, 8453, 10], [bob]) }),
      );
      assert.lengthOf((yield* session.get).accounts, 3);
      const events: Array<unknown> = [];
      other!.on("accountsChanged", (accounts: unknown) => events.push(accounts));
      yield* Effect.orDie(
        requested(other!, {
          method: "wallet_switchEthereumChain",
          params: [{ chainId: "0x2105" }],
        }),
      );
      // it reads there what it did not hear
      assert.deepStrictEqual(events, [[bob]]);
      assert.deepStrictEqual((yield* other!.get).accounts, (yield* session.get).accounts);
      yield* first.close;
      yield* deaf.close;
      const { service } = yield* page(relay, kept);
      const [again] = yield* service.sessions;
      assert.deepStrictEqual(yield* Effect.orDie(requested(again!, { method: "eth_accounts" })), [
        bob,
      ]);
      assert.strictEqual(
        yield* Effect.orDie(requested(again!, { method: "eth_chainId" })),
        "0x2105",
      );
    }),
  );
});

describe("two tabs that write a session at once, on a store that takes its time", () => {
  /** The second tab read the session, and has not written it yet: `write` lets it. */
  const between = Effect.gen(function* () {
    const { first, kept, relay, session, wallet } = yield* visited;
    const [writing, gate] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    const slow = {
      ...kept,
      set: (name: string, value: string | Uint8Array) =>
        Deferred.succeed(writing, undefined).pipe(
          Effect.andThen(Deferred.await(gate)),
          Effect.andThen(kept.set(name, value)),
        ),
    };
    const deaf = yield* page({ ...relay, subscribe: () => Effect.void }, slow);
    const [other] = yield* deaf.service.sessions;
    const switching = yield* Effect.forkChild(
      requested(other!, {
        method: "wallet_switchEthereumChain",
        params: [{ chainId: "0x2105" }],
      }),
    );
    yield* Deferred.await(writing);
    return {
      session,
      wallet,
      write: Effect.andThen(Deferred.succeed(gate, undefined), Effect.orDie(Fiber.join(switching))),
      /** What a page that is opened once both are done has. */
      next: Effect.gen(function* () {
        yield* settled;
        yield* first.close;
        yield* deaf.close;
        return yield* Effect.orDie((yield* page(relay, kept)).service.sessions);
      }),
    };
  });

  it.effect("keep what the wallet said to one of them", () =>
    Effect.gen(function* () {
      const { next, wallet, write } = yield* between;
      // the wallet takes alice away, and approves bob
      const update = yield* Effect.forkChild(
        wallet.ask("wc_sessionUpdate", { namespaces: approving([1, 8453], [bob]) }),
      );
      yield* settled;
      yield* write;
      yield* Effect.orDie(Fiber.join(update));
      const [again] = yield* next;
      assert.deepStrictEqual(yield* Effect.orDie(requested(again!, { method: "eth_accounts" })), [
        bob,
      ]);
    }),
  );

  it.effect("do not bring back one that is ended", () =>
    Effect.gen(function* () {
      const { next, session, write } = yield* between;
      const leaving = yield* Effect.forkChild(session.disconnect);
      yield* settled;
      yield* write;
      yield* Fiber.join(leaving);
      assert.deepStrictEqual(yield* next, []);
    }),
  );
});

describe("a session that is ended", () => {
  it.effect("is over at once, and the wallet is told at the next start when it could not be", () =>
    Effect.gen(function* () {
      const { first, kept, relay, session, wallet } = yield* visited;
      yield* first.close;
      const away = { ...relay, publish: () => Effect.never };
      const offline = yield* page(away, kept);
      const [again] = yield* offline.service.sessions;
      const leaving = yield* Effect.forkChild(again!.disconnect, { startImmediately: true });
      yield* until(offline.service, (sessions) => sessions.length === 0);
      assert.isUndefined(leaving.pollUnsafe());
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(leaving);
      yield* offline.close;
      assert.deepStrictEqual(yield* Effect.orDie(kept.keys), [
        `walletconnect/app/leaving/${session.topic}`,
      ]);
      const { service } = yield* page(relay, kept);
      assert.strictEqual((yield* Queue.take(wallet.inbox)).method, "wc_sessionDelete");
      assert.deepStrictEqual(yield* service.sessions, []);
    }),
  );

  it.effect("is not there again when another tab writes it once more", () =>
    Effect.gen(function* () {
      const { first, kept, relay, session, wallet } = yield* visited;
      const name = `walletconnect/app/session/${session.topic}`;
      const written = (yield* Effect.orDie(kept.get(name)))!;
      // this tab does not know yet that the other one ended it
      yield* Effect.orDie(kept.remove(name));
      yield* wallet.event("chainChanged", 8453, "eip155:8453");
      yield* until(first.service, (sessions) => sessions.length === 0);
      assert.isUndefined(yield* Effect.orDie(kept.get(name)));
      // and a tab of an earlier version wrote it: the wallet is still to be told
      yield* Effect.orDie(kept.set(name, written));
      yield* Effect.orDie(
        kept.set(
          `walletconnect/app/leaving/${session.topic}`,
          JSON.stringify({ key: JSON.parse(written).key, until: 86_400_000 }),
        ),
      );
      const { service } = yield* page({ ...relay, publish: () => Effect.never }, kept);
      assert.deepStrictEqual(yield* service.sessions, []);
      assert.isUndefined(yield* Effect.orDie(kept.get(name)));
    }),
  );

  it.effect("in another tab is over as soon as the wallet says something of it", () =>
    Effect.gen(function* () {
      const { kept, session, wallet } = yield* visited;
      yield* Effect.orDie(kept.remove(`walletconnect/app/session/${session.topic}`));
      const ended = yield* Deferred.make<void>();
      session.on("disconnect", () => Deferred.doneUnsafe(ended, Exit.void));
      yield* wallet.event("chainChanged", 8453, "eip155:8453");
      yield* Deferred.await(ended);
      assert.strictEqual(
        (yield* Effect.flip(requested(session, { method: "eth_accounts" }))).code,
        4900,
      );
    }),
  );

  it.effect("is not there again while a slow store still has it", () =>
    Effect.gen(function* () {
      const { first, kept, relay, session, wallet } = yield* visited;
      yield* first.close;
      const gate = yield* Deferred.make<void>();
      const slow = {
        ...kept,
        remove: (name: string) => Effect.andThen(Deferred.await(gate), kept.remove(name)),
      };
      const { service } = yield* page(relay, slow);
      yield* until(service, (sessions) => sessions.length === 1);
      yield* Effect.forkChild(wallet.ask("wc_sessionDelete", { code: 6000, message: "" }));
      yield* until(service, (sessions) => sessions.length === 0);
      const name = `walletconnect/app/session/${session.topic}`;
      assert.isDefined(yield* Effect.orDie(kept.get(name)));
      assert.deepStrictEqual(yield* service.sessions, []);
      yield* Deferred.succeed(gate, undefined);
      yield* waitFor(Effect.map(Effect.orDie(kept.get(name)), (now) => now === undefined));
      assert.deepStrictEqual(yield* service.sessions, []);
    }),
  );

  it.effect("in one tab is over in the other at its next look", () =>
    Effect.gen(function* () {
      const { first, kept, relay } = yield* visited;
      const { service } = yield* page({ ...relay, subscribe: () => Effect.void }, kept);
      const [other] = yield* service.sessions;
      const [session] = yield* first.service.sessions;
      yield* session!.disconnect;
      assert.deepStrictEqual(yield* service.sessions, []);
      assert.deepStrictEqual((yield* other!.get).accounts, []);
    }),
  );
});

describe("a store", () => {
  it.effect("that does not write has the session for this visit, and the log says so once", () =>
    Effect.gen(function* () {
      const logged: Array<unknown> = [];
      const logger = Logger.make(({ message }) => void logged.push([message].flat()[0]));
      const relay = yield* memory;
      const kept = yield* store;
      const full = KeyValueStore.make({ ...kept, set: () => refused("set") });
      yield* Effect.gen(function* () {
        const { close, service } = yield* page(relay, full);
        const { approval, uri } = yield* service.connect();
        const proposal = yield* scan(relay, uri);
        const wallet = yield* proposal.approve({ namespaces: approving([1, 8453]) });
        const session = yield* approval;
        // what the wallet says of it is written too
        yield* wallet.event("chainChanged", 8453, "eip155:8453");
        yield* settled;
        assert.strictEqual(yield* requested(session, { method: "eth_chainId" }), "0x2105");
        assert.deepStrictEqual(yield* service.sessions, [session]);
        yield* close;
      }).pipe(Effect.provide(Logger.layer([logger])));
      assert.lengthOf(logged, 1);
      assert.include(String(logged[0]), "The KeyValueStore refused");
      const next = yield* page(relay, full);
      assert.deepStrictEqual(yield* next.service.sessions, []);
      assert.deepStrictEqual(yield* kept.keys, []);
    }),
  );

  it.effect("that neither writes nor reads fails the connection, and tells the wallet", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const service = yield* start(
        relay,
        KeyValueStore.make({ ...kept, get: () => refused("get"), set: () => refused("set") }),
      );
      const { approval, uri } = yield* service.connect();
      const proposal = yield* scan(relay, uri);
      const wallet = yield* proposal.approve({ namespaces: approving([1]) });
      const error = yield* Effect.flip(approval);
      assert.deepInclude(error, { _tag: "WalletConnectError", reason: { _tag: "Storage" } });
      assert.strictEqual((yield* Queue.take(wallet.inbox)).method, "wc_sessionDelete");
    }),
  );

  it.effect("that is full is one with what it refused, until another tab writes there", () =>
    Effect.gen(function* () {
      const page = yield* Page.storage;
      const { items } = page;
      /** What an app has of the storage of its page, from its load to its close. */
      const visit = tolerant(
        Layer.effect(KeyValueStore.KeyValueStore)(KeyValueStore.KeyValueStore),
      ).pipe(Layer.provide(Wallets.storage));
      page.room = 100;
      items.set("cart", "x".repeat(80));
      yield* Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore;
        yield* store.set("a", "short");
        yield* store.set("b", "x".repeat(20));
        assert.deepStrictEqual(yield* store.keys, ["cart", "a", "b"]);
        assert.strictEqual(yield* store.size, 3);
        // longer than what is there, which stays for the other tabs
        yield* store.set("a", "y".repeat(20));
        assert.strictEqual(yield* store.get("a"), "y".repeat(20));
        assert.strictEqual(items.get("a"), "short");
        assert.strictEqual(yield* store.size, 3);
        // another tab wrote it since, or removed it
        items.set("a", "other");
        assert.strictEqual(yield* store.get("a"), "other");
        yield* store.set("a", "y".repeat(20));
        // written as it is there: that has room
        yield* store.set("a", "other");
        assert.strictEqual(yield* store.get("a"), "other");
        yield* store.set("a", "y".repeat(20));
        items.delete("a");
        assert.deepStrictEqual(yield* store.keys, ["cart", "b"]);
        assert.isUndefined(yield* store.get("a"));
        // there is room again
        items.delete("cart");
        yield* store.set("b", "z".repeat(20));
        assert.strictEqual(items.get("b"), "z".repeat(20));
        items.set("cart", "x".repeat(80));
        yield* store.set("c", "x".repeat(20));
        yield* store.remove("c");
        assert.isUndefined(yield* store.get("c"));
        yield* store.set("c", "x".repeat(20));
      }).pipe(Effect.provide(visit));
      // the page is loaded again
      yield* Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore;
        assert.deepStrictEqual(yield* store.keys, ["b", "cart"]);
        yield* store.set("c", "x".repeat(20));
        yield* store.clear;
        assert.deepStrictEqual([yield* store.keys, items.size], [[], 0]);
      }).pipe(Effect.provide(visit));
    }),
  );

  it.effect("that does not read fails `sessions`", () =>
    Effect.gen(function* () {
      const kept = yield* store;
      const service = yield* start(yield* memory, {
        ...kept,
        keys: refused("keys"),
      });
      const error = yield* Effect.flip(service.sessions);
      assert.strictEqual(error.reason._tag, "Storage");
      assert.include(error.message, "could not list");
      // what a page follows goes on, with what this program knows
      assert.deepStrictEqual(Option.getOrThrow(yield* Stream.runHead(service.changes)), []);
    }),
  );

  describe("written by another version of the app, in another tab", () => {
    const newer = JSON.stringify({ version: 2, key: "aa", expiry: 700_000 });

    it.effect("keeps what this one cannot read, and this one starts without it", () =>
      Effect.gen(function* () {
        const { first, kept, relay, session } = yield* visited;
        yield* first.close;
        const names = ["session", "leaving", "code"].map(
          (folder, index) => `walletconnect/app/${folder}/${`0${index}`.repeat(32)}`,
        );
        for (const name of names) yield* Effect.orDie(kept.set(name, newer));
        const { service } = yield* page(relay, kept);
        assert.deepStrictEqual(
          (yield* service.sessions).map(({ topic }) => topic),
          [session.topic],
        );
        yield* settled;
        for (const name of names) {
          assert.strictEqual(yield* Effect.orDie(kept.get(name)), newer, name);
        }
      }),
    );

    it.effect("a session this one has goes on here, and is not written over", () =>
      Effect.gen(function* () {
        const { first, kept, session, wallet } = yield* visited;
        const name = `walletconnect/app/session/${session.topic}`;
        yield* Effect.orDie(kept.set(name, newer));
        yield* wallet.event("chainChanged", 8453, "eip155:8453");
        yield* settled;
        assert.strictEqual(yield* Effect.orDie(kept.get(name)), newer);
        assert.deepStrictEqual(yield* first.service.sessions, [session]);
        assert.strictEqual(
          yield* Effect.orDie(requested(session, { method: "eth_chainId" })),
          "0x2105",
        );
      }),
    );

    it.effect("is told by the version of the record, though all of it would read", () =>
      Effect.gen(function* () {
        const { first, kept, relay, session, wallet } = yield* visited;
        const name = `walletconnect/app/session/${session.topic}`;
        const { v, ...record } = JSON.parse((yield* Effect.orDie(kept.get(name)))!);
        assert.strictEqual(v, 1);
        const next = JSON.stringify({ ...record, v: 2, more: "this one would leave it out" });
        yield* Effect.orDie(kept.set(name, next));
        yield* wallet.event("chainChanged", 8453, "eip155:8453");
        yield* settled;
        yield* first.close;
        const second = yield* page(relay, kept);
        assert.deepStrictEqual(yield* second.service.sessions, []);
        yield* settled;
        yield* second.close;
        assert.strictEqual(yield* Effect.orDie(kept.get(name)), next);
        // what was written before there was a version has the form of the first one
        yield* Effect.orDie(kept.set(name, JSON.stringify(record)));
        const { service } = yield* page(relay, kept);
        assert.lengthOf(yield* service.sessions, 1);
      }),
    );
  });

  it.effect("with records nobody can read is one without them", () =>
    Effect.gen(function* () {
      const { first, kept, relay, session } = yield* visited;
      yield* first.close;
      const name = `walletconnect/app/session/${session.topic}`;
      yield* Effect.orDie(kept.set("walletconnect/app/session/00", "{"));
      yield* Effect.orDie(kept.set("walletconnect/app/session/01", "1"));
      yield* Effect.orDie(kept.set("other", "1"));
      const { service } = yield* page(relay, kept);
      assert.deepStrictEqual(
        (yield* service.sessions).map(({ topic }) => topic),
        [session.topic],
      );
      // one that cannot be read is of no use, and may hold a key
      assert.deepStrictEqual((yield* Effect.orDie(kept.keys)).toSorted(), ["other", name]);
    }),
  );

  it.effect("that is slow makes one session of one that is kept", () =>
    Effect.gen(function* () {
      const { first, kept, relay, session } = yield* visited;
      yield* first.close;
      const gate = yield* Deferred.make<void>();
      const slow = {
        ...kept,
        get: (name: string) => Effect.andThen(Deferred.await(gate), kept.get(name)),
      };
      const { service } = yield* page(relay, slow);
      const reading = yield* Effect.forkChild(
        Effect.all([service.sessions, service.sessions], { concurrency: "unbounded" }),
      );
      yield* Deferred.succeed(gate, undefined);
      const [one, other] = yield* Fiber.join(reading);
      assert.strictEqual(one[0]?.topic, session.topic);
      assert.strictEqual(one[0], other[0]);
    }),
  );
});
