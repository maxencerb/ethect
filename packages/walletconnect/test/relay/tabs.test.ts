import { assert, describe, it } from "@effect/vitest";
import { Context, Effect, Exit, Fiber, Layer, Scope } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { Relay } from "../../src/relay.ts";
import { chains, start, store } from "../harness/app.ts";
import { requested, until as listed } from "../harness/ask.ts";
import * as LiveRelay from "../harness/liveRelay.ts";
import { alice, approving, scan } from "../harness/wallet.ts";

const topic = "0a".repeat(32);

/**
 * Waits for what goes through the channel between the tabs, which is of the platform: its messages
 * come on their own time, and not on the clock of a test.
 */
const until = (condition: () => boolean) =>
  Effect.repeat(
    Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 1))),
    { until: () => condition() },
  );

/** Long enough for a message to go from tab to tab, when there is nothing to wait for. */
const pause = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 20)));

const over = (live: LiveRelay.LiveRelay, kept: KeyValueStore.KeyValueStore) =>
  Relay.webSocket({ url: "wss://relay.example.com" }).pipe(
    Layer.provide([live.layer, Layer.succeed(KeyValueStore.KeyValueStore)(kept)]),
  );

/** A tab: a relay that is there until the tab is closed. */
const tab = (layer: Layer.Layer<Relay.Relay>) =>
  Effect.gen(function* () {
    const scope = yield* Effect.acquireRelease(Scope.make(), (scope) =>
      Scope.close(scope, Exit.void),
    );
    const relay = Context.get(yield* Layer.buildWithScope(Layer.fresh(layer), scope), Relay.Relay);
    return { relay, scope, close: Scope.close(scope, Exit.void) };
  });

const listening = (relay: Relay.Relay["Service"], name = topic) =>
  Effect.gen(function* () {
    const heard: Array<string> = [];
    yield* relay.subscribe(name, ({ message }) => Effect.sync(() => void heard.push(message)));
    return heard;
  });

const message = (text: string): Relay.Outgoing => ({ topic, message: text, tag: 1108, ttl: 300 });

/** Two tabs of an app, the first of which has the socket, and a wallet with a relay of its own. */
const opened = Effect.gen(function* () {
  const live = yield* LiveRelay.make;
  const kept = yield* store;
  const layer = Relay.acrossTabs(over(live, kept));
  const first = yield* tab(layer);
  const second = yield* tab(layer);
  const wallet = yield* tab(over(live, yield* store));
  return { live, kept, first, second, wallet };
});

describe("two tabs of an app", () => {
  it.effect("each with a socket: one of them hears nothing", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const kept = yield* store;
      const first = yield* listening((yield* tab(over(live, kept))).relay);
      const second = yield* listening((yield* tab(over(live, kept))).relay);
      const wallet = yield* tab(over(live, yield* store));
      yield* wallet.relay.publish(message("one"));
      yield* until(() => live.unread(topic) === 0);
      assert.deepStrictEqual([first, second], [["one"], []]);
    }),
  );

  it.effect("with one socket between them: both hear everything", () =>
    Effect.gen(function* () {
      const { first, live, second, wallet } = yield* opened;
      const one = yield* listening(first.relay);
      const two = yield* listening(second.relay);
      yield* wallet.relay.publish(message("one"));
      yield* until(() => one.length === 1 && two.length === 1);
      assert.strictEqual(live.dialed.length, 2);
      assert.strictEqual(live.asked("irn_subscribe").length, 1);
      // what one tab says, the other one hears too, since the relay would not say it
      const heard = yield* listening(wallet.relay);
      yield* second.relay.publish(message("two"));
      yield* until(() => heard.length === 1 && one.length === 2);
      assert.deepStrictEqual([one, heard], [["one", "two"], ["two"]]);
      assert.strictEqual(live.dialed.length, 2);
    }),
  );

  it.effect("the second has the socket once the first is closed, and misses nothing", () =>
    Effect.gen(function* () {
      const { first, kept, live, second, wallet } = yield* opened;
      yield* listening(first.relay);
      const heard = yield* listening(second.relay);
      yield* first.close;
      yield* wallet.relay.publish(message("one"));
      yield* until(() => heard.length === 1);
      assert.strictEqual(live.sockets.size, 2);
      yield* until(() => live.unread(topic) === 0);
      // a third one that opens later goes through the second
      const third = yield* listening((yield* tab(Relay.acrossTabs(over(live, kept)))).relay);
      yield* wallet.relay.publish(message("two"));
      yield* until(() => heard.length === 2 && third.length === 1);
      assert.strictEqual(live.sockets.size, 2);
    }),
  );

  it.effect("a call that waits when the first is closed is made by the next", () =>
    Effect.gen(function* () {
      const { first, live, second } = yield* opened;
      yield* first.relay.publish(message("one"));
      live.silent = true;
      const publishing = yield* Effect.forkChild(second.relay.publish(message("two")));
      yield* until(() => live.sockets.size === 1);
      const frames = live.frames.length;
      yield* pause;
      yield* first.close;
      live.silent = false;
      yield* Fiber.join(publishing);
      assert.isAbove(live.frames.length, frames);
    }),
  );

  it.effect("a message for a tab that was killed is there for the next one that wants it", () =>
    Effect.gen(function* () {
      const { first, live, second, wallet } = yield* opened;
      yield* listening(first.relay, "0b".repeat(32));
      // it asked for the topic, and then neither reads nor says that it leaves
      const killed = new BroadcastChannel(`walletconnect/relay/${yield* first.relay.id}`);
      const ask = { _tag: "Follow", topic };
      killed.postMessage({ _tag: "Ask", from: "killed", call: 1, ask });
      killed.close();
      yield* until(() => live.asked("irn_subscribe").length === 2);
      yield* wallet.relay.publish(message("one"));
      yield* pause;
      assert.strictEqual(live.unread(topic), 1);
      const heard = yield* listening(second.relay);
      yield* until(() => heard.length === 1 && live.unread(topic) === 0);
    }),
  );

  it.effect("a first tab that a phone stopped has its place taken", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const kept = yield* store;
      const wallet = yield* tab(over(live, yield* store));
      const second = yield* tab(Relay.acrossTabs(over(live, kept)));
      yield* second.relay.publish(message("zero"));
      yield* second.close;
      // a tab that is stopped holds the lock, and answers nothing
      const name = `walletconnect/relay/${yield* wallet.relay.id}`;
      const taken = yield* Effect.acquireRelease(
        Effect.sync(() => {
          let release = () => {};
          const held = new Promise<void>((resolve) => (release = resolve));
          const lost = { yes: false };
          navigator.locks
            .request(name, () => held)
            .then(
              () => {},
              () => (lost.yes = true),
            );
          return { lost, release: () => release() };
        }),
        ({ release }) => Effect.sync(release),
      );
      const third = yield* tab(Relay.acrossTabs(Layer.succeed(Relay.Relay)(wallet.relay)));
      const publishing = yield* Effect.forkChild(third.relay.publish(message("one")));
      yield* pause;
      assert.isUndefined(publishing.pollUnsafe());
      yield* TestClock.adjust("3 seconds");
      yield* until(() => publishing.pollUnsafe() !== undefined);
      yield* Fiber.join(publishing);
      assert.isTrue(taken.lost.yes);
    }),
  );

  it.effect("a failure of the relay is told to the tab that asked", () =>
    Effect.gen(function* () {
      const { live, second } = yield* opened;
      live.refusal = "Project not found";
      const error = yield* Effect.flip(second.relay.publish(message("one")));
      assert.deepInclude(error, { _tag: "RelayError", reason: "ProjectId" });
      assert.include(error.message, "Check the id");
      const listened = yield* Effect.flip(listening(second.relay));
      assert.strictEqual(listened.reason, "ProjectId");
    }),
  );

  it.effect("without locks or channels, each has the relay as it is", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const kept = yield* store;
      const { BroadcastChannel } = globalThis;
      yield* Effect.acquireRelease(
        Effect.sync(() => Reflect.deleteProperty(globalThis, "BroadcastChannel")),
        () => Effect.sync(() => Object.assign(globalThis, { BroadcastChannel })),
      );
      const { relay } = yield* tab(Relay.acrossTabs(over(live, kept)));
      yield* relay.publish(message("one"));
      assert.strictEqual(live.dialed.length, 1);
    }),
  );
});

describe("a session in two tabs", () => {
  it.effect("answers each tab for what it asked, and changes and ends in both", () =>
    Effect.gen(function* () {
      const { first, kept, live, second, wallet } = yield* opened;
      const one = yield* start(first.relay, kept);
      const two = yield* start(second.relay, kept);
      const { approval, uri } = yield* one.connect({ chains });
      const proposal = yield* scan(wallet.relay, uri);
      const phone = yield* proposal.approve({ namespaces: approving([1, 8453]) });
      const session = yield* approval;
      yield* Effect.orDie(phone.settled);
      // the other tab has it as soon as it looks
      const [other] = yield* two.sessions;
      assert.strictEqual(other?.topic, session.topic);

      const signing = yield* Effect.forkChild(
        Effect.all(
          [session, other!].map((provider, index) =>
            requested(provider, { method: "personal_sign", params: [`0x0${index}`, alice] }),
          ),
          { concurrency: "unbounded" },
        ),
      );
      for (const asked of [yield* phone.next, yield* phone.next]) {
        const [text] = asked.params as ReadonlyArray<string>;
        yield* asked.succeed(`${text}ff`);
      }
      assert.deepStrictEqual(yield* Effect.orDie(Fiber.join(signing)), ["0x00ff", "0x01ff"]);

      yield* Effect.orDie(phone.ask("wc_sessionUpdate", { namespaces: approving([1]) }));
      const chainsOf = (it: typeof session) =>
        Effect.runSync(it.get).accounts.map(({ chainId }) => chainId);
      yield* until(() => chainsOf(session).length === 1 && chainsOf(other!).length === 1);

      // each is on a chain of its own
      assert.strictEqual(yield* Effect.orDie(requested(other!, { method: "eth_chainId" })), "0x1");
      yield* other!.disconnect;
      yield* listed(one, (sessions) => sessions.length === 0);
      assert.deepStrictEqual((yield* session.get).accounts, []);
      assert.isAtMost(live.sockets.size, 2);
    }),
  );
});
