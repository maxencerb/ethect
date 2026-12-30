/** A session, on the side that decides what is in it. */
import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Queue, Result, Scope, Stream } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { approving } from "../harness/wallet.ts";
import * as Channel from "../../src/protocol/channel.ts";
import * as Messages from "../../src/protocol/messages.ts";
import { RelayError } from "../../src/relay/errors.ts";
import type { Wallet } from "../../src/wallet.ts";
import * as App from "../harness/app.ts";
import { requested, until } from "../harness/ask.ts";
import { settled } from "../harness/clock.ts";
import * as Dapp from "../harness/dapp.ts";
import * as Phone from "../harness/phone.ts";

const { alice, bob } = Phone;
const DAY = 24 * 60 * 60 * 1000;

describe("a session of a wallet", () => {
  it.effect("changes for the app as soon as the wallet changes it", () =>
    Effect.gen(function* () {
      const { service, session, theirs } = yield* Phone.connected();
      const heard: Array<unknown> = [];
      session.on("accountsChanged", (accounts) => heard.push(accounts));
      yield* theirs.update({ chains: [App.base], accounts: [bob] });
      assert.deepStrictEqual((yield* theirs.get).accounts, [{ address: bob, chainId: 8453 }]);
      yield* until(service, ([one]) => one !== undefined && heard.length > 0);
      assert.deepStrictEqual((yield* session.get).accounts, [{ address: bob, chainId: 8453 }]);
      assert.strictEqual(yield* requested(session, { method: "eth_chainId" }), "0x2105");
      // once, though the event is sent beside the update
      assert.deepStrictEqual(heard, [["0x70997970C51812dc3A010C7d01b50e0d17dc79C8"]]);
      // what the app may ask did not change
      assert.include((yield* theirs.get).methods, "personal_sign");
    }),
  );

  it.effect("tells an update on the wire, and which accounts there are", () =>
    Effect.gen(function* () {
      const { app, session } = yield* Phone.reached();
      yield* session.update({ chains: [App.mainnet], accounts: [bob, alice] });
      const update = yield* Queue.take(app.inbox);
      assert.strictEqual(update.method, "wc_sessionUpdate");
      assert.deepNestedPropertyVal(update.params, "namespaces.eip155.chains", ["eip155:1"]);
      const event = yield* Queue.take(app.inbox);
      assert.deepStrictEqual(event.params, {
        event: {
          name: "accountsChanged",
          data: [
            "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
            "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
          ],
        },
        chainId: "eip155:1",
      });
      // a chain more changes no account
      yield* session.update({ chains: App.chains, accounts: [bob, alice] });
      assert.strictEqual((yield* Queue.take(app.inbox)).method, "wc_sessionUpdate");
      yield* session.emit({ name: "chainChanged", data: 8453, chainId: 8453 });
      const { params } = yield* Queue.take(app.inbox);
      assert.deepStrictEqual(params, {
        event: { name: "chainChanged", data: 8453 },
        chainId: "eip155:8453",
      });
    }),
  );

  it.effect("has one account at least, and only the events the app asked for", () =>
    Effect.gen(function* () {
      const { session } = yield* Phone.reached();
      for (const work of [
        session.update({ chains: [], accounts: [alice] }),
        session.update({ chains: App.chains, accounts: [] }),
        session.emit({ name: "message", data: 1, chainId: 1 }),
        session.emit({ name: "chainChanged", data: 10, chainId: 10 }),
        session.emit({ name: "chainChanged", data: 1n, chainId: 1 }),
      ]) {
        const error = yield* Effect.flip(work);
        assert.strictEqual(error.reason._tag, "Unsupported");
      }
      assert.lengthOf((yield* session.get).accounts, 2);
    }),
  );

  it.effect("lasts seven days from the last time it was extended, on both sides", () =>
    Effect.gen(function* () {
      const { service, session, theirs, wallet } = yield* Phone.connected();
      yield* TestClock.adjust("3 days");
      yield* theirs.extend;
      yield* until(service, ([one]) => one !== undefined);
      yield* TestClock.adjust("1 second");
      assert.strictEqual((yield* theirs.get).expiresAt.epochMilliseconds, 10 * DAY);
      assert.strictEqual((yield* session.get).expiresAt.epochMilliseconds, 10 * DAY);
      yield* TestClock.adjust("7 days");
      assert.deepStrictEqual(yield* wallet.sessions, []);
      assert.deepStrictEqual(yield* service.sessions, []);
      const error = yield* Effect.flip(theirs.extend);
      assert.strictEqual(error.reason._tag, "Ended");
    }),
  );

  it.effect("ends on both sides, whichever ends it", () =>
    Effect.gen(function* () {
      for (const isWallet of [true, false]) {
        const { own, service, session, store, theirs, wallet } = yield* Phone.connected();
        yield* isWallet ? theirs.disconnect : session.disconnect;
        yield* until(service, (sessions) => sessions.length === 0);
        yield* TestClock.adjust("1 second");
        assert.deepStrictEqual(yield* wallet.sessions, []);
        assert.deepStrictEqual((yield* theirs.get).accounts, []);
        for (const kept of [own, store]) {
          assert.deepStrictEqual(
            (yield* kept.keys).filter((key) => !key.startsWith("walletconnect/relay")),
            [],
          );
        }
      }
    }),
  );

  it.effect("says who ended it: the app, the wallet, or its time", () =>
    Effect.gen(function* () {
      const { close, relay, store, session, app, wallet } = yield* Phone.reached();
      const endOf = (of: Wallet.Wallet["Service"]) =>
        Effect.map(Phone.next(of.ended), ({ _tag, session }) => [_tag, session.app.name]);
      // an app that left while the wallet was closed
      yield* close;
      yield* app.say("wc_sessionDelete", { code: 6000, message: "User disconnected." });
      const again = yield* Phone.open(relay, store);
      assert.deepStrictEqual(yield* endOf(again), ["App", "Test dapp"]);
      assert.deepStrictEqual((yield* session.get).accounts.length, 2);
      assert.isDefined(wallet);

      const mine = yield* Phone.reached();
      const tab = yield* Phone.open(mine.relay, mine.store);
      assert.lengthOf(yield* tab.sessions, 1);
      yield* settled; // it reads its store no more, and hears of the end from the relay
      yield* mine.session.disconnect;
      const { _tag, session: over } = yield* Phone.next(mine.wallet.ended);
      assert.strictEqual(_tag, "Wallet");
      assert.strictEqual(over, mine.session);
      // the message to the app comes to the other tab as well
      assert.deepStrictEqual(yield* endOf(tab), ["Wallet", "Test dapp"]);

      const left = yield* Phone.reached();
      const other = yield* Phone.open(left.relay, left.store);
      assert.lengthOf(yield* other.sessions, 1);
      // disconnected with no network, and told at the next start
      const offline = new RelayError({ reason: { _tag: "Unreachable" }, message: "away" });
      const gone = { ...left.relay, publish: () => Effect.fail(offline) };
      const phone = yield* Scope.make();
      const away = yield* Scope.provide(Phone.open(gone, left.store), phone);
      const [last] = yield* away.sessions;
      yield* settled;
      yield* last!.disconnect;
      yield* Scope.close(phone, Exit.void);
      yield* Phone.open(left.relay, left.store);
      assert.deepStrictEqual(yield* endOf(other), ["Wallet", "Test dapp"]);

      const old = yield* Phone.reached();
      yield* TestClock.adjust("7 days");
      assert.deepStrictEqual(yield* endOf(old.wallet), ["Expired", "Test dapp"]);
    }),
  );

  it.effect("is not for the app to change, which is told so", () =>
    Effect.gen(function* () {
      const { app, session } = yield* Phone.reached({ chains: [App.mainnet] });
      const before = yield* session.get;
      const update = { namespaces: approving([1, 10]) };
      const asking = yield* app.say("wc_sessionUpdate", update);
      assert.strictEqual((yield* Effect.flip(asking)).code, 3003);
      assert.deepStrictEqual(yield* session.get, before);
    }),
  );

  it.effect("stays as its wallet changed it, though the app refuses the change", () =>
    Effect.gen(function* () {
      const { app, relay, session } = yield* Phone.reached();
      yield* session.update({ chains: [App.mainnet], accounts: [bob] });
      const update = yield* Queue.take(app.inbox);
      const channel = yield* Channel.make(relay);
      const no = new Messages.Refusal({ code: 3000, message: "No" });
      yield* channel.answer(app.room, update, Result.fail(no));
      yield* settled;
      assert.deepStrictEqual((yield* session.get).accounts, [{ address: bob, chainId: 1 }]);
    }),
  );

  it.effect("is still listed when the store cannot be, and its end is told", () =>
    Effect.gen(function* () {
      const { app, close, relay, store } = yield* Phone.reached();
      yield* close;
      const broken = new KeyValueStore.KeyValueStoreError({ method: "keys", message: "broken" });
      let isBroken = false;
      const wallet = yield* Phone.open(relay, {
        ...store,
        keys: Effect.suspend(() => (isBroken ? Effect.fail(broken) : store.keys)),
      });
      const session = (yield* wallet.sessions)[0]!;
      isBroken = true;
      assert.strictEqual((yield* Effect.flip(wallet.sessions)).reason._tag, "Storage");
      assert.deepStrictEqual(yield* Phone.next(wallet.changes), [session]);
      yield* app.ask("personal_sign", ["0x00", alice]);
      const { over } = yield* Phone.next(wallet.requests);
      yield* session.disconnect;
      yield* over;
      assert.deepStrictEqual(yield* Phone.next(wallet.ended), { _tag: "Wallet", session });
    }),
  );

  it.effect("does not say that it changed when an update comes late, or again", () =>
    Effect.gen(function* () {
      const { app, session, wallet } = yield* Phone.reached();
      yield* session.update({ chains: [App.mainnet], accounts: [bob] });
      let changes = 0;
      yield* wallet.changes.pipe(
        Stream.runForEach(() => Effect.sync(() => void changes++)),
        Effect.forkScoped,
      );
      yield* settled;
      assert.strictEqual(changes, 1);
      yield* app.say("wc_sessionUpdate", { namespaces: approving([1, 10]) }, 1);
      yield* settled;
      assert.strictEqual(changes, 1);
    }),
  );

  it.effect("answers a ping", () =>
    Effect.gen(function* () {
      const { app } = yield* Phone.reached();
      assert.isTrue(yield* Effect.flatten(app.say("wc_sessionPing", {})));
    }),
  );

  it.effect("is extended by its app, seven days ahead at most, and once by one message", () =>
    Effect.gen(function* () {
      const { app, session } = yield* Phone.reached();
      const days = Effect.map(session.get, ({ expiresAt }) => expiresAt.epochMilliseconds / DAY);
      yield* TestClock.adjust("1 day");
      const extend = (id: number, day: number) =>
        Effect.flatten(app.say("wc_sessionExtend", { expiry: day * 24 * 60 * 60 }, id));
      assert.isTrue(yield* extend(5, 30));
      assert.strictEqual(yield* days, 8);
      yield* TestClock.adjust("1 day");
      // a relay may give a message twice: it is answered again, and counts once
      assert.isTrue(yield* extend(5, 30));
      assert.strictEqual(yield* days, 8);
      assert.isTrue(yield* extend(6, 30));
      assert.strictEqual(yield* days, 9);
    }),
  );

  it.effect("does not go back to what the store has, when an app says something meanwhile", () =>
    Effect.gen(function* () {
      const { app, session, store } = yield* Phone.reached();
      const { set } = store;
      const slow = yield* Deferred.make<void>();
      Object.assign(store, {
        set: (name: string, text: string) => Effect.andThen(Deferred.await(slow), set(name, text)),
      });
      const updating = yield* Effect.forkChild(
        session.update({ chains: [App.mainnet], accounts: [bob] }),
        { startImmediately: true },
      );
      // the account is taken back, and the store does not have it yet
      yield* app.say("wc_sessionUpdate", { namespaces: approving([1]) });
      const refused = yield* app.ask("personal_sign", ["0x00", alice]);
      assert.strictEqual((yield* Effect.flip(refused)).code, 4100);
      yield* Deferred.succeed(slow, undefined);
      yield* Fiber.join(updating);
      assert.deepStrictEqual((yield* session.get).accounts, [{ address: bob, chainId: 1 }]);
    }),
  );

  it.effect("is there at the next start, and still speaks", () =>
    Effect.gen(function* () {
      const { app, close, relay, session, store } = yield* Phone.reached();
      yield* close;
      assert.strictEqual((yield* Effect.flip(session.extend)).reason._tag, "Closed");
      const wallet = yield* Phone.open(relay, store);
      const [again] = yield* wallet.sessions;
      assert.strictEqual(again!.topic, session.topic);
      assert.deepStrictEqual(again!.app, session.app);
      assert.deepStrictEqual(yield* again!.get, yield* session.get);
      yield* app.ask("personal_sign", ["0x00", alice]);
      const request = yield* Phone.next(wallet.requests);
      assert.strictEqual(request.session, again);
    }),
  );
});

describe("two tabs of a wallet", () => {
  it.effect("have the same session, and what one changed holds in the other", () =>
    Effect.gen(function* () {
      const tags: Array<number> = [];
      const { app, relay, session, store } = yield* Phone.reached({}, undefined, (relay) => ({
        ...relay,
        publish: (message) =>
          Effect.andThen(
            Effect.sync(() => tags.push(message.tag)),
            relay.publish(message),
          ),
      }));
      const tab = yield* Phone.open(relay, store);
      const [same] = yield* tab.sessions;
      yield* session.update({ chains: [App.mainnet], accounts: [bob] });
      yield* Phone.until(tab, ({ accounts }) => accounts.length === 1);
      assert.deepStrictEqual((yield* same!.get).accounts, [{ address: bob, chainId: 1 }]);
      // the other tab does not refuse it: it is an update of the wallet
      yield* TestClock.adjust("1 second");
      assert.notInclude(tags, 1105);
      const asking = yield* app.ask("personal_sign", ["0x00", alice]);
      assert.strictEqual((yield* Effect.flip(asking)).code, 4100);
    }),
  );

  it.effect("do not both take a code: the second has it once the first is closed", () =>
    Effect.gen(function* () {
      const { close, relay, store, wallet } = yield* Phone.reached();
      const { uri } = yield* Dapp.show(relay);
      yield* wallet.pair(uri);
      const tab = yield* Phone.open(relay, store);
      const waiting = yield* Effect.forkChild(Phone.next(tab.proposals));
      yield* TestClock.adjust("1 second");
      yield* settled;
      assert.isUndefined(waiting.pollUnsafe());
      yield* close;
      const proposal = yield* Fiber.join(waiting);
      assert.deepStrictEqual(proposal.optional.chainIds, [1, 8453]);
    }),
  );
});
