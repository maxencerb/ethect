import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Queue, Scope } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import * as Envelope from "../../src/protocol/envelope.ts";
import type { Relay } from "../../src/relay.ts";
import { chains, connected, start, store } from "../harness/app.ts";
import { memory, requested, until } from "../harness/ask.ts";
import { opened, tap } from "../harness/tap.ts";
import { alice, approving, scan } from "../harness/wallet.ts";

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
  const { approval, uri } = yield* first.service.connect({ chains });
  const proposal = yield* scan(relay, uri);
  const wallet = yield* proposal.approve({ namespaces: approving([1, 8453]) });
  const session = yield* approval;
  yield* Effect.orDie(wallet.settled);
  return { relay, kept, first, wallet, session };
});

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
      yield* Effect.orDie(kept.keys).pipe(
        Effect.tap(() => Effect.yieldNow),
        Effect.repeat({ until: (keys) => keys.length === 0 }),
      );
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

describe("a message", () => {
  it.effect("that comes twice counts once, and one that is late is passed over", () =>
    Effect.gen(function* () {
      const tapped = tap(yield* memory);
      const service = yield* start(tapped.relay, yield* store);
      const { approval, uri } = yield* service.connect({ chains });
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
  it.effect("that does not write fails the connection, and tells the wallet", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const service = yield* start(
        relay,
        KeyValueStore.make({ ...kept, set: () => refused("set") }),
      );
      const { approval, uri } = yield* service.connect({ chains });
      const proposal = yield* scan(relay, uri);
      const wallet = yield* proposal.approve({ namespaces: approving([1]) });
      const error = yield* Effect.flip(approval);
      assert.deepInclude(error, { _tag: "WalletConnectError", reason: "Storage" });
      assert.strictEqual((yield* Queue.take(wallet.inbox)).method, "wc_sessionDelete");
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
      assert.strictEqual(error.reason, "Storage");
      assert.include(error.message, "could not list");
    }),
  );

  it.effect("with records nobody can read is one without them", () =>
    Effect.gen(function* () {
      const { first, kept, relay, session } = yield* visited;
      yield* first.close;
      const name = `walletconnect/app/session/${session.topic}`;
      yield* Effect.orDie(kept.set("walletconnect/app/session/00", "{"));
      yield* Effect.orDie(kept.set("walletconnect/app/session/01", "{}"));
      yield* Effect.orDie(kept.set("other", "1"));
      const { service } = yield* page(relay, kept);
      assert.deepStrictEqual(
        (yield* service.sessions).map(({ topic }) => topic),
        [session.topic],
      );
      assert.isDefined(yield* Effect.orDie(kept.get(name)));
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
