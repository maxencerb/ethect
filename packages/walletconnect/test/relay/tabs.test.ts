import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import {
  Clock,
  Context,
  DateTime,
  Effect,
  Exit,
  Fiber,
  Latch,
  Layer,
  Option,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { Relay } from "../../src/relay.ts";
import { start, store } from "../harness/app.ts";
import { requested, until as listed } from "../harness/ask.ts";
import { drowsy } from "../harness/clock.ts";
import * as Page from "../harness/page.ts";
import * as LiveRelay from "../harness/liveRelay.ts";
import { listening, topic } from "../harness/tap.ts";
import { alice, approving, scan } from "../harness/wallet.ts";

/**
 * Waits for what goes through the channel between the tabs, which is of the platform: its messages
 * come on their own time, and not on the clock of a test.
 */
const until = (condition: () => boolean) =>
  Effect.promise(() =>
    vi.waitUntil(condition, { interval: 1, timeout: 5000 }).catch(() => {
      assert.fail(`It never came to be: ${condition.toString()}`);
    }),
  );

/** Long enough for a message to go from tab to tab, when there is nothing to wait for. */
const pause = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 20)));

const over = (live: LiveRelay.LiveRelay, kept: KeyValueStore.KeyValueStore) =>
  Relay.webSocket("wss://relay.example.com").pipe(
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

const message = (text: string): Relay.Outgoing => ({ topic, message: text, tag: 1108, ttl: 300 });

/** What the tabs of an app go by, for their lock and for their channel. */
const nameOf = (id: string) => `walletconnect/relay/1/${id}`;

/** Lets the time of a test pass a second at a time, and the messages between tabs with it. */
const pass = (seconds: number) =>
  Effect.forEach(
    Array.from({ length: seconds }),
    () =>
      Effect.andThen(
        TestClock.adjust("1 second"),
        Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 1))),
      ),
    { discard: true },
  );

/** A tab that holds the lock, and that the phone stopped: it answers nothing. */
const stopped = (id: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      const lost = { yes: false };
      navigator.locks
        .request(nameOf(id), () => held)
        .then(
          () => {},
          () => (lost.yes = true),
        );
      return { lost, release: () => release() };
    }),
    ({ release }) => Effect.sync(release),
  );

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
      const killed = new BroadcastChannel(nameOf(yield* first.relay.id));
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

  it.effect("a message that a tab did not read is said again when the tab asks for it", () =>
    Effect.gen(function* () {
      const { first, live, wallet } = yield* opened;
      yield* listening(first.relay, "0b".repeat(32));
      const other = new BroadcastChannel(nameOf(yield* first.relay.id));
      const said: Array<string> = [];
      other.onmessage = ({ data }) => data._tag === "Message" && said.push(data.id);
      const ask = (_tag: string, call: number) =>
        other.postMessage({ _tag: "Ask", from: "other", call, ask: { _tag, topic } });
      ask("Follow", 1);
      yield* until(() => live.asked("irn_subscribe").length === 2);
      yield* wallet.relay.publish(message("one"));
      yield* until(() => said.length === 1);
      ask("Refresh", 2);
      yield* until(() => said.length === 2);
      assert.strictEqual(said[0], said[1]);
      other.postMessage({ _tag: "Read", topic, id: said[0] });
      yield* until(() => live.unread(topic) === 0);
      other.close();
    }),
  );

  it.effect("a tab that asks for what was kept waits until it has read it itself", () =>
    Effect.gen(function* () {
      const { first, second, wallet } = yield* opened;
      const heard = yield* listening(first.relay);
      const gate = yield* Latch.make(false);
      const read: Array<string> = [];
      yield* second.relay.subscribe(topic, ({ message }) =>
        Effect.map(gate.await, () => void read.push(message)),
      );
      yield* wallet.relay.publish(message("the end"));
      yield* until(() => heard.length === 1);
      const asking = yield* Effect.forkChild(second.relay.refresh(topic));
      yield* pause;
      assert.isUndefined(asking.pollUnsafe());
      yield* gate.open;
      yield* Fiber.join(asking);
      assert.deepStrictEqual(read, ["the end"]);
    }),
  );

  it.effect("with nothing to listen to say nothing to each other", () =>
    Effect.gen(function* () {
      const { first } = yield* opened;
      yield* first.relay.publish(message("one"));
      // until its socket is closed, which it says
      yield* pass(3);
      yield* pause;
      const other = new BroadcastChannel(nameOf(yield* first.relay.id));
      const said: Array<unknown> = [];
      other.onmessage = ({ data }) => said.push(data);
      yield* pass(60);
      yield* pause;
      other.close();
      assert.deepStrictEqual(said, []);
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
      const taken = yield* stopped(yield* wallet.relay.id);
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

  it.effect("a tab that listens and asks nothing finds out that the first one is stopped", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const wallet = yield* tab(over(live, yield* store));
      const own = yield* tab(over(live, yield* store));
      const id = yield* own.relay.id;
      // a first tab that does what it is asked, and then is stopped
      const { lost } = yield* stopped(id);
      const first = new BroadcastChannel(nameOf(id));
      first.onmessage = ({ data }) => {
        if (data._tag !== "Ask") return;
        for (const _tag of ["Heard", "Done"]) {
          first.postMessage({ _tag, to: data.from, call: data.call });
        }
      };
      const second = yield* tab(Relay.acrossTabs(Layer.succeed(Relay.Relay)(own.relay)));
      const heard = yield* listening(second.relay);
      first.close();
      yield* wallet.relay.publish(message("one"));
      yield* pass(15);
      assert.deepStrictEqual([lost.yes, heard], [false, []]);
      yield* pass(10);
      yield* until(() => heard.length > 0);
      assert.isTrue(lost.yes);
    }),
  );

  it.effect("a tab that asks again while it waits has one thing done", () =>
    Effect.gen(function* () {
      const { live, second } = yield* opened;
      live.unanswered.add("irn_publish");
      const publishing = yield* Effect.forkChild(second.relay.publish(message("one")));
      yield* until(() => live.asked("irn_publish").length === 1);
      // it asked three times by then
      yield* pass(8);
      assert.strictEqual(live.asked("irn_publish").length, 1);
      live.unanswered.clear();
      live.drop();
      yield* pass(2);
      yield* Fiber.join(publishing);
    }),
  );

  it.effect("what a tab that is closed may have sent is not said to be lost by the next", () =>
    Effect.gen(function* () {
      const { first, live, second } = yield* opened;
      yield* listening(first.relay, "0b".repeat(32));
      live.unanswered.add("irn_publish");
      const publishing = yield* Effect.forkChild(Effect.exit(second.relay.publish(message("pay"))));
      yield* until(() => live.asked("irn_publish").length === 1);
      live.unanswered.clear();
      live.unreachable = true;
      yield* first.close;
      // the next one reaches no relay for longer than a call waits
      yield* pass(45);
      assert.isUndefined(publishing.pollUnsafe());
      live.unreachable = false;
      yield* pass(10);
      assert.isTrue(Exit.isSuccess(yield* Fiber.join(publishing)));
      // while one that no tab was on is lost for certain
      live.unreachable = true;
      live.drop();
      const failing = yield* Effect.forkChild(Effect.flip(second.relay.publish(message("next"))));
      yield* pass(35);
      assert.strictEqual((yield* Fiber.join(failing)).reason._tag, "Unreachable");
    }),
  );

  it.effect(
    "a tab that died as it sent a message is heard of late, and the message is not lost",
    () =>
      Effect.gen(function* () {
        const { first, live } = yield* opened;
        yield* listening(first.relay, "0b".repeat(32));
        live.unreachable = true;
        live.drop();
        const channel = new BroadcastChannel(nameOf(yield* first.relay.id));
        channel.onmessage = ({ data }) => {
          // the last word of the tab that was the first before
          if (data.ask?._tag === "Publish")
            channel.postMessage({
              _tag: "Heard",
              to: data.from,
              call: data.call,
              by: "the one before",
            });
        };
        const publishing = yield* Effect.forkChild(
          Effect.exit(first.relay.publish(message("pay"))),
        );
        yield* pass(45);
        assert.isUndefined(publishing.pollUnsafe());
        live.unreachable = false;
        yield* pass(10);
        channel.close();
        assert.isTrue(Exit.isSuccess(yield* Fiber.join(publishing)));
      }),
  );

  it.effect("each tab knows whether the relay is away, also one that opens no socket", () =>
    Effect.gen(function* () {
      const { first, kept, live, second } = yield* opened;
      const watching = (relay: Relay.Relay["Service"]) =>
        Effect.gen(function* () {
          const seen: Array<Relay.State> = [];
          yield* relay.changes.pipe(
            Stream.runForEach((state) => Effect.sync(() => void seen.push(state))),
            Effect.forkScoped,
          );
          return seen;
        });
      const tags = (seen: ReadonlyArray<Relay.State>) => seen.map(({ _tag }) => _tag);
      const one = yield* watching(first.relay);
      const two = yield* watching(second.relay);
      yield* pause;
      // to look at it connects nothing
      assert.deepStrictEqual([tags(one), tags(two), live.dialed.length], [["Idle"], ["Idle"], 0]);
      yield* listening(first.relay);
      yield* listening(second.relay);
      yield* until(() => two.at(-1)?._tag === "Connected");
      yield* pass(10);
      live.unreachable = true;
      live.drop();
      yield* until(() => two.at(-1)?._tag === "Away");
      const away = two.at(-1)!;
      assert.deepStrictEqual(tags(one), ["Idle", "Connecting", "Connected", "Connecting", "Away"]);
      assert.deepStrictEqual(away, one.at(-1));
      assert.instanceOf(away._tag === "Away" ? away.error : undefined, Relay.Error);
      // a tab that opens now knows it too, as soon as it asks for something
      const third = yield* tab(Relay.acrossTabs(over(live, kept)));
      const three = yield* watching(third.relay);
      yield* Effect.forkChild(Effect.exit(listening(third.relay)));
      yield* until(() => three.at(-1)?._tag === "Away");
      // the first one leaves, and the next one finds the relay
      live.unreachable = false;
      yield* first.close;
      yield* pass(2);
      yield* until(() => [two, three].every((seen) => seen.at(-1)?._tag === "Connected"));
    }),
  );

  it.effect("what is asked as the relay goes away does not say that it is still there", () =>
    Effect.gen(function* () {
      const states = yield* SubscriptionRef.make<Relay.State>({ _tag: "Connected" });
      const own = Layer.succeed(Relay.Relay)({
        id: Effect.succeed("a client"),
        changes: SubscriptionRef.changes(states),
        publish: () => Effect.void,
        subscribe: () => Effect.void,
        refresh: () => Effect.void,
      });
      const { relay } = yield* tab(Relay.acrossTabs(own));
      const seen: Array<Relay.State> = [];
      yield* relay.publish(message("one"));
      yield* relay.changes.pipe(
        Stream.runForEach((state) => Effect.sync(() => void seen.push(state))),
        Effect.forkScoped,
      );
      yield* until(() => seen.at(-1)?._tag === "Connected");
      const error = new Relay.Error({ reason: { _tag: "Unreachable" }, message: "No network" });
      yield* SubscriptionRef.set(states, { _tag: "Away", since: DateTime.makeUnsafe(0), error });
      yield* relay.publish(message("two"));
      yield* pause;
      assert.deepStrictEqual(
        seen.map(({ _tag }) => _tag),
        ["Connected", "Away"],
      );
    }),
  );

  it.effect("a word nobody knows stops nothing", () =>
    Effect.gen(function* () {
      const { first, second, wallet } = yield* opened;
      const heard = yield* listening(first.relay);
      const channel = new BroadcastChannel(nameOf(yield* first.relay.id));
      for (const word of [{ _tag: "Hello" }, { _tag: "Message" }, { _tag: "Ask" }, null, 7]) {
        channel.postMessage(word);
      }
      yield* pause;
      yield* wallet.relay.publish(message("one"));
      // it may come twice: it is said again to a tab that asks for its topic
      yield* until(() => heard.length > 0);
      yield* second.relay.publish(message("two"));
      channel.close();
    }),
  );

  it.effect("a tab that is closed says so to who waits, and to every call after", () =>
    Effect.gen(function* () {
      const { live, second } = yield* opened;
      live.unanswered.add("irn_publish");
      const sent = yield* Effect.forkChild(Effect.flip(second.relay.publish(message("one"))));
      yield* until(() => live.asked("irn_publish").length === 1);
      yield* second.close;
      assert.strictEqual((yield* Fiber.join(sent)).reason._tag, "Unconfirmed");
      assert.strictEqual(
        (yield* Effect.flip(second.relay.publish(message("two")))).reason._tag,
        "Closed",
      );
      assert.strictEqual((yield* Effect.flip(second.relay.refresh(topic))).reason._tag, "Closed");
    }),
  );

  it.effect("a visit that connects nothing writes nothing, opens nothing and asks nothing", () =>
    Effect.gen(function* () {
      const { kept, live, first } = yield* opened;
      const service = yield* start(first.relay, kept);
      assert.deepStrictEqual(yield* service.sessions, []);
      yield* pass(60);
      assert.deepStrictEqual(yield* Effect.orDie(kept.keys), []);
      assert.strictEqual(live.dialed.length, 0);
      const { held } = yield* Effect.promise(() => navigator.locks.query());
      assert.deepStrictEqual(
        held!.filter(({ name }) => name!.startsWith("walletconnect/")),
        [],
      );
    }),
  );

  it.effect("two tabs that open at the same instant are one client, however slow the store", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const kept = yield* store;
      let waits = 0;
      const slow: KeyValueStore.KeyValueStore = {
        ...kept,
        get: (name: string) =>
          Effect.andThen(Effect.sleep(`${(waits++ * 7) % 5} millis`), kept.get(name)),
        set: (name, value) =>
          Effect.andThen(Effect.sleep(`${(waits++ * 3) % 7} millis`), kept.set(name, value)),
      };
      const one = yield* tab(over(live, slow));
      const other = yield* tab(over(live, slow));
      const both = yield* Effect.forkChild(
        Effect.all([one.relay.id, other.relay.id], { concurrency: "unbounded" }),
      );
      yield* pass(2);
      const [first, second] = yield* Fiber.join(both);
      assert.strictEqual(first, second);
    }),
  );

  it.effect("a failure of the relay is told to the tab that asked", () =>
    Effect.gen(function* () {
      const { live, second } = yield* opened;
      live.refusal = "Project not found";
      const error = yield* Effect.flip(second.relay.publish(message("one")));
      assert.deepInclude(error, { _tag: "RelayError", reason: { _tag: "ProjectId" } });
      assert.include(error.message, "Check the id");
      const listened = yield* Effect.flip(listening(second.relay));
      assert.strictEqual(listened.reason._tag, "ProjectId");
    }),
  );

  it.effect(
    "a tab that a browser freezes gives its place at once, and has it all when it is back",
    () =>
      Effect.gen(function* () {
        const live = yield* LiveRelay.make;
        const kept = yield* store;
        const layer = Relay.acrossTabs(over(live, kept));
        const wallet = yield* tab(over(live, yield* store));
        const near = yield* Page.install;
        const first = yield* tab(layer);
        const one = yield* listening(first.relay);
        // the pages are two, and each hears of itself alone
        const far = yield* Page.install;
        const second = yield* tab(layer);
        const two = yield* listening(second.relay);
        yield* pass(6);
        for (const [page, asleep, awake] of [
          [near, "freeze", "resume"],
          [far, "pagehide", "pageshow"],
        ] as const) {
          const sockets = live.sockets.size;
          page.dispatch(asleep);
          // nothing runs in a page after that: its socket is closed by then
          assert.strictEqual(live.sockets.size, sockets - 1);
          yield* wallet.relay.publish(message(asleep));
          yield* until(() => one.concat(two).includes(asleep) && live.unread(topic) === 0);
          page.dispatch(awake);
          yield* pause;
          yield* wallet.relay.publish(message(awake));
          yield* until(() => two.includes(awake) && one.includes(awake));
        }
      }),
  );

  it.effect("a tab that comes back asks again for what it wants: the first may be another", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const own = yield* tab(over(live, yield* store));
      const id = yield* own.relay.id;
      const { lost } = yield* stopped(id);
      const first = new BroadcastChannel(nameOf(id));
      const asked: Array<string> = [];
      first.onmessage = ({ data }) => {
        if (data._tag !== "Ask") return;
        asked.push(data.ask._tag);
        for (const _tag of ["Heard", "Done"]) {
          first.postMessage({ _tag, to: data.from, call: data.call });
        }
      };
      const page = yield* Page.install;
      const second = yield* tab(Relay.acrossTabs(Layer.succeed(Relay.Relay)(own.relay)));
      yield* listening(second.relay);
      assert.deepStrictEqual(asked, ["Follow"]);
      page.dispatch("pagehide");
      yield* pause;
      page.dispatch("pageshow");
      yield* until(() => asked.length === 2);
      assert.deepStrictEqual([asked, lost.yes], [["Follow", "Follow"], false]);
      first.close();
    }),
  );

  describe("a tab that wakes, and that waited for its message to be sent", () => {
    /** A tab that is stopped as it waits. Another one is first, and says what a test has it say. */
    const waking = (more: Partial<Relay.Outgoing>, sleeps: Effect.Effect<void>) =>
      Effect.gen(function* () {
        const live = yield* LiveRelay.make;
        const own = yield* tab(over(live, yield* store));
        const id = yield* own.relay.id;
        yield* stopped(id);
        const channel = yield* Effect.acquireRelease(
          Effect.sync(() => new BroadcastChannel(nameOf(id))),
          (channel) => Effect.sync(() => channel.close()),
        );
        const asked: Array<{ readonly from: string; readonly call: number }> = [];
        const say = (word: object) => {
          const { call, from: to } = asked[0]!;
          channel.postMessage({ to, call, by: "first", state: { _tag: "Connected" }, ...word });
        };
        channel.onmessage = ({ data }) => {
          if (data._tag !== "Ask" || data.ask._tag !== "Publish") return;
          asked.push(data);
          say({ _tag: "Heard" });
        };
        const page = yield* Page.install;
        const { relay } = yield* tab(Relay.acrossTabs(Layer.succeed(Relay.Relay)(own.relay)));
        const publishing = yield* Effect.forkChild(
          Effect.exit(relay.publish({ ...message("pay"), ...more })),
        );
        yield* until(() => asked.length === 1);
        page.dispatch("pagehide");
        yield* sleeps;
        page.dispatch("pageshow");
        yield* pause;
        return { asked, publishing, say };
      });

    it.effect("does not have it sent once its time is over", () =>
      drowsy((sleep) =>
        Effect.gen(function* () {
          const { asked, publishing } = yield* waking(
            { until: LiveRelay.START + 60_000 },
            Effect.sync(() => sleep(120_000)),
          );
          assert.lengthOf(asked, 1);
          // the first time it was asked, the other tab may have done it
          const error = yield* Effect.flip(Effect.flatten(Fiber.join(publishing)));
          assert.strictEqual(error.reason._tag, "Unconfirmed");
        }),
      ),
    );

    it.effect("says that it may have been sent, when the second time it is refused", () =>
      Effect.gen(function* () {
        const { publishing, say } = yield* waking({}, pause);
        say({ _tag: "Done", why: { reason: { _tag: "Refused" }, message: "Too many" } });
        const error = yield* Effect.flip(Effect.flatten(Fiber.join(publishing)));
        assert.strictEqual(error.reason._tag, "Unconfirmed");
        assert.include(error.message, "Too many");
      }),
    );

    it.effect("does not take what was said of it before for the end of it: it asked again", () =>
      Effect.gen(function* () {
        const { asked, publishing, say } = yield* waking({}, pause);
        assert.lengthOf(asked, 2);
        const why = { reason: { _tag: "Unreachable" }, message: "Nothing was sent" };
        say({ _tag: "Done", why });
        yield* pause;
        assert.isUndefined(publishing.pollUnsafe());
        say({ _tag: "Done" });
        assert.isTrue(Exit.isSuccess(yield* Fiber.join(publishing)));
      }),
    );
  });

  describe("a payment under way, and a tab that is stopped", () => {
    /** The tab that pays has the socket, or another one has it. */
    const paying = (stops: "the only tab" | "the first tab" | "the one that pays") =>
      Effect.gen(function* () {
        const live = yield* LiveRelay.make;
        const layer = Relay.acrossTabs(over(live, yield* store));
        const pages = [];
        const tabs = [];
        for (let left = stops === "the only tab" ? 1 : 2; left > 0; left--) {
          // the pages are two, and each hears of itself alone
          pages.push(yield* Page.install);
          tabs.push(yield* tab(layer));
          yield* listening(tabs.at(-1)!.relay, "0b".repeat(32));
        }
        yield* pass(6);
        const { relay } = tabs.at(-1)!;
        const pay = Effect.forkChild(Effect.exit(relay.publish(message("pay"))), {
          startImmediately: true,
        });
        return { live, pay, page: stops === "the first tab" ? pages[0]! : pages.at(-1)! };
      });

    for (const stops of ["the only tab", "the first tab", "the one that pays"] as const) {
      for (const [asleep, awake] of [
        ["freeze", "resume"],
        ["pagehide", "pageshow"],
      ] as const) {
        /** With no network for as long as a call waits, and longer. Then there is one. */
        const isSentLater = (
          live: LiveRelay.LiveRelay,
          waiting: Fiber.Fiber<Exit.Exit<void, Relay.Error>>,
          page: { dispatch: (event: string) => boolean },
        ) =>
          Effect.gen(function* () {
            live.unreachable = true;
            live.drop();
            yield* pause;
            page.dispatch(awake);
            yield* pass(45);
            assert.isUndefined(waiting.pollUnsafe());
            live.unreachable = false;
            yield* pass(12);
            assert.deepStrictEqual(waiting.pollUnsafe(), Exit.succeed(Exit.void));
          });

        it.effect(`${stops}, ${asleep}, in the instant it was asked for`, () =>
          Effect.gen(function* () {
            const { live, page, pay } = yield* paying(stops);
            const waiting = yield* pay;
            page.dispatch(asleep);
            yield* isSentLater(live, waiting, page);
            assert.isAtLeast(live.unread(topic), 1);
          }),
        );

        it.effect(`${stops}, ${asleep}, before a socket took it: it is sent once`, () =>
          Effect.gen(function* () {
            const { live, page, pay } = yield* paying(stops);
            live.unreachable = true;
            live.drop();
            const waiting = yield* pay;
            yield* pause;
            page.dispatch(asleep);
            yield* isSentLater(live, waiting, page);
            assert.strictEqual(live.unread(topic), 1);
          }),
        );

        it.effect(`${stops}, ${asleep}, once a socket took it, and before the answer`, () =>
          Effect.gen(function* () {
            const { live, page, pay } = yield* paying(stops);
            live.unanswered.add("irn_publish");
            const waiting = yield* pay;
            yield* until(() => live.unread(topic) === 1);
            live.unanswered.clear();
            page.dispatch(asleep);
            yield* isSentLater(live, waiting, page);
          }),
        );

        it.effect(`${stops}, ${asleep}, after the answer: it is not sent again`, () =>
          Effect.gen(function* () {
            const { live, page, pay } = yield* paying(stops);
            assert.isTrue(Exit.isSuccess(yield* Fiber.join(yield* pay)));
            page.dispatch(asleep);
            yield* pause;
            page.dispatch(awake);
            yield* pass(12);
            assert.strictEqual(live.unread(topic), 1);
          }),
        );
      }
    }
  });

  /** A tab of an older version of the page, or one of a test: it says what it is told to say. */
  const speaking = (name: string) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const channel = new BroadcastChannel(name);
        const said: Array<any> = [];
        const on = { ask: (() => {}) as (data: any) => void };
        channel.onmessage = ({ data }) => {
          said.push(data);
          if (data._tag === "Ask") on.ask(data);
        };
        return { on, said, say: (word: object) => channel.postMessage(word), channel };
      }),
      ({ channel }) => Effect.sync(() => channel.close()),
    );

  it.effect("says once more that a message was not sent, and sends it no more", () =>
    Effect.gen(function* () {
      const { first, live } = yield* opened;
      yield* listening(first.relay, "0b".repeat(32));
      live.unreachable = true;
      live.drop();
      const { said, say } = yield* speaking(nameOf(yield* first.relay.id));
      const ask = (more = {}) =>
        Effect.map(Clock.currentTimeMillis, (at) =>
          say({
            _tag: "Ask",
            from: "other",
            call: 1,
            at,
            ask: { _tag: "Publish", message: message("pay"), ...more },
          }),
        );
      const answers = () => said.filter(({ _tag, to }) => _tag === "Done" && to === "other");
      yield* ask();
      yield* pause;
      yield* pass(31);
      yield* until(() => answers().length === 1);
      // a question that was on its way as the answer was
      yield* pass(10);
      yield* ask();
      yield* until(() => answers().length === 2);
      assert.deepStrictEqual(
        answers().map(({ why }) => why.reason._tag),
        ["Unreachable", "Unreachable"],
      );
      live.unreachable = false;
      yield* pass(12);
      assert.lengthOf(live.asked("irn_publish"), 0);
      // one that another tab may have sent, nobody was told of: it is tried again
      yield* ask({ isAgain: true });
      yield* until(() => live.unread(topic) === 1);
    }),
  );

  it.effect("does not do what is for another first tab, and says that it is the first now", () =>
    Effect.gen(function* () {
      const { first, live } = yield* opened;
      yield* listening(first.relay, "0b".repeat(32));
      const { said, say } = yield* speaking(nameOf(yield* first.relay.id));
      const ask = { _tag: "Publish", message: message("pay"), to: "the one before" };
      say({ _tag: "Ask", from: "other", call: 1, ask, at: LiveRelay.START });
      yield* until(() => said.some(({ _tag, to, by }) => _tag === "Heard" && to === "other" && by));
      yield* pause;
      assert.lengthOf(live.asked("irn_publish"), 0);
    }),
  );

  it.effect("a first tab of an older version may have sent what the next one did not", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const layer = over(live, yield* store);
      const id = yield* (yield* tab(layer)).relay.id;
      const { release } = yield* stopped(id);
      const { on, say } = yield* speaking(nameOf(id));
      // it goes by no name
      on.ask = ({ call, from }) => say({ _tag: "Heard", to: from, call });
      const { relay } = yield* tab(Relay.acrossTabs(layer));
      const waiting = yield* Effect.forkChild(Effect.exit(relay.publish(message("pay"))));
      yield* pass(4);
      live.unreachable = true;
      // another one of that version has its place, and sent nothing
      const why = { reason: { _tag: "Unreachable" }, message: "Nothing was sent" };
      on.ask = ({ call, from }) => {
        say({ _tag: "Heard", to: from, call });
        say({ _tag: "Done", to: from, call, why });
      };
      yield* pass(4);
      assert.isUndefined(waiting.pollUnsafe());
      on.ask = () => {};
      release();
      yield* pass(45);
      assert.isUndefined(waiting.pollUnsafe());
      live.unreachable = false;
      yield* pass(12);
      assert.isTrue(Exit.isSuccess(yield* Fiber.join(waiting)));
    }),
  );

  for (const isTold of [true, false]) {
    it.effect(
      `a message is not sent an hour late by a ${isTold ? "page that was stopped" : "machine that slept"}`,
      () =>
        drowsy((sleep) =>
          Effect.gen(function* () {
            const live = yield* LiveRelay.make;
            const page = yield* Page.install;
            const { relay } = yield* tab(Relay.acrossTabs(over(live, yield* store)));
            yield* listening(relay, "0b".repeat(32));
            live.unreachable = true;
            live.drop();
            const waiting = yield* Effect.forkChild(Effect.exit(relay.publish(message("pay"))));
            yield* pass(2);
            if (isTold) page.dispatch("freeze");
            sleep(3_600_000);
            live.unreachable = false;
            if (isTold) page.dispatch("resume");
            yield* pass(20);
            assert.isTrue(Exit.isFailure(yield* Fiber.join(waiting)));
            assert.lengthOf(live.asked("irn_publish"), 0);
          }),
        ),
    );
  }

  it.effect("a message goes to the first tab with its end, however late it is asked", () =>
    Effect.gen(function* () {
      const { first, live, second } = yield* opened;
      yield* listening(first.relay, "0b".repeat(32));
      const { said } = yield* speaking(nameOf(yield* first.relay.id));
      live.unanswered.add("irn_publish");
      yield* Effect.forkChild(second.relay.publish(message("pay")));
      yield* pass(8);
      const ends = said.flatMap(({ _tag, ask }) =>
        _tag === "Ask" && ask._tag === "Publish" ? [ask.message.until] : [],
      );
      assert.isAtLeast(ends.length, 3);
      assert.deepStrictEqual([...new Set(ends)], [LiveRelay.START + 300_000]);
    }),
  );

  it.effect("a message that a first tab took and says nothing of may have been sent", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const layer = over(live, yield* store);
      const id = yield* (yield* tab(layer)).relay.id;
      yield* stopped(id);
      const { on, say } = yield* speaking(nameOf(id));
      on.ask = ({ call, from }) => say({ _tag: "Heard", to: from, call, by: "first" });
      const { relay } = yield* tab(Relay.acrossTabs(layer));
      const pay = { ...message("pay"), until: LiveRelay.START + 10_000 };
      const waiting = yield* Effect.forkChild(Effect.flip(relay.publish(pay)));
      yield* pass(9);
      assert.isUndefined(waiting.pollUnsafe());
      yield* pass(2);
      assert.strictEqual((yield* Fiber.join(waiting)).reason._tag, "Unconfirmed");
    }),
  );

  it.effect("a payment that is cancelled while the relay is away is not sent once it is back", () =>
    Effect.gen(function* () {
      const { first, live, second } = yield* opened;
      yield* listening(first.relay, "0b".repeat(32));
      live.unreachable = true;
      live.drop();
      const paying = yield* Effect.forkChild(second.relay.publish(message("pay")));
      const kept = yield* Effect.forkChild(second.relay.publish(message("another")));
      yield* pass(4);
      yield* Fiber.interrupt(paying);
      yield* pass(4);
      live.unreachable = false;
      yield* pass(10);
      yield* Fiber.join(kept);
      assert.deepStrictEqual(
        live.asked("irn_publish").map(({ params }) => params.message),
        ["another"],
      );
    }),
  );

  for (const how of ["gives up", "is closed"] as const) {
    it.effect(`a tab that ${how} as it asks for a topic takes nothing from who wants it too`, () =>
      Effect.gen(function* () {
        const { first, live, second, wallet } = yield* opened;
        yield* listening(first.relay, "0b".repeat(32));
        live.unanswered.add("irn_subscribe");
        const [asking, leaving] = how === "is closed" ? [first, second] : [second, first];
        const one = yield* Effect.forkChild(Effect.scoped(listening(leaving.relay)));
        yield* until(() => live.asked("irn_subscribe").length === 2);
        const two = yield* Effect.forkScoped(listening(asking.relay));
        yield* pause;
        if (how === "is closed") yield* leaving.close;
        else yield* Fiber.interrupt(one);
        live.unanswered.clear();
        live.drop();
        yield* pass(12);
        yield* wallet.relay.publish(message("one"));
        yield* pause;
        assert.deepStrictEqual(two.pollUnsafe(), Exit.succeed(["one"]));
      }),
    );
  }

  it.effect("a tab that is closed has nothing sent later of what it waited for", () =>
    Effect.gen(function* () {
      const { first, live, second } = yield* opened;
      yield* listening(first.relay, "0b".repeat(32));
      live.unreachable = true;
      live.drop();
      const paying = yield* Effect.forkChild(Effect.flip(second.relay.publish(message("pay"))));
      yield* pass(4);
      yield* second.close;
      assert.strictEqual((yield* Fiber.join(paying)).reason._tag, "Unconfirmed");
      live.unreachable = false;
      yield* pass(10);
      assert.lengthOf(live.asked("irn_publish"), 0);
    }),
  );

  it.effect("a first tab that loses its place, and has it back, may have sent a message", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const { relay } = yield* tab(Relay.acrossTabs(over(live, yield* store)));
      yield* listening(relay, "0b".repeat(32));
      yield* pass(6);
      live.unanswered.add("irn_publish");
      const waiting = yield* Effect.forkChild(Effect.exit(relay.publish(message("pay"))));
      yield* until(() => live.unread(topic) === 1);
      // another tab takes the lock, and is closed before it says a word
      const name = nameOf(yield* relay.id);
      yield* Effect.promise(() => navigator.locks.request(name, { steal: true }, () => {}));
      live.unreachable = true;
      live.drop();
      yield* pass(45);
      assert.isUndefined(waiting.pollUnsafe());
    }),
  );

  it.effect("a tab whose place was taken does not answer as the first, and sends nothing", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const { relay } = yield* tab(Relay.acrossTabs(over(live, yield* store)));
      yield* listening(relay);
      const name = nameOf(yield* relay.id);
      const channel = new BroadcastChannel(name);
      const heard: Array<number> = [];
      channel.onmessage = ({ data: { _tag, to, call } }) =>
        _tag === "Heard" && to === "other" && heard.push(call);
      const ask = (call: number, text: string) =>
        channel.postMessage({
          _tag: "Ask",
          from: "other",
          call,
          ask: { _tag: "Publish", message: message(text) },
          at: LiveRelay.START,
        });
      ask(1, "one");
      yield* until(() => live.asked("irn_publish").length === 1);
      // another tab is the first from now on, and sends what is asked
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      yield* Effect.addFinalizer(() => Effect.sync(release));
      void navigator.locks.request(name, { steal: true }, () => held);
      yield* pause;
      ask(2, "two");
      yield* pause;
      // who asks would think that two tabs may have sent it, and be in doubt for nothing
      assert.deepStrictEqual([heard, live.asked("irn_publish").length], [[1], 1]);
      channel.close();
    }),
  );

  it.effect("a tab that wakes with nothing to listen to is `Idle`, whatever it heard before", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const own = yield* tab(over(live, yield* store));
      const id = yield* own.relay.id;
      yield* stopped(id);
      const { on, say } = yield* speaking(nameOf(id));
      const state = {
        _tag: "Away",
        since: 1,
        error: { reason: { _tag: "Unreachable" }, message: "" },
      };
      on.ask = ({ call, from }) => {
        say({ _tag: "Heard", to: from, call, by: "first", state });
        say({ _tag: "Done", to: from, call });
      };
      const page = yield* Page.install;
      const { relay } = yield* tab(Relay.acrossTabs(Layer.succeed(Relay.Relay)(own.relay)));
      yield* relay.publish(message("one"));
      const now = Effect.map(
        Stream.runHead(relay.changes),
        Option.map(({ _tag }) => _tag),
      );
      assert.deepStrictEqual(yield* now, Option.some("Away"));
      // a time crosses between tabs as a number, and is a time again here
      const [away] = yield* Stream.runCollect(Stream.take(relay.changes, 1));
      assert(away?._tag === "Away");
      assert.deepStrictEqual(away.since, DateTime.makeUnsafe(1));
      page.dispatch("freeze");
      page.dispatch("resume");
      assert.deepStrictEqual(yield* now, Option.some("Idle"));
    }),
  );

  it.effect("a tab that is stopped does not ask to be the first again", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const page = yield* Page.install;
      const { relay } = yield* tab(Relay.acrossTabs(over(live, yield* store)));
      yield* listening(relay);
      const holders = Effect.map(
        Effect.promise(() => navigator.locks.query()),
        ({ held = [], pending = [] }) =>
          [...held, ...pending].filter(({ name }) => name?.startsWith("walletconnect/relay/1/"))
            .length,
      );
      assert.strictEqual(yield* holders, 1);
      page.dispatch("freeze");
      yield* pause;
      assert.strictEqual(yield* holders, 0);
      page.dispatch("resume");
      yield* pause;
      assert.strictEqual(yield* holders, 1);
    }),
  );

  it.effect("a tab that wakes does not do what it was asked while it was stopped", () =>
    Effect.gen(function* () {
      const { first, live } = yield* opened;
      yield* listening(first.relay);
      const channel = new BroadcastChannel(nameOf(yield* first.relay.id));
      const heard: Array<string> = [];
      channel.onmessage = ({ data }) => data.to === "other" && heard.push(data._tag);
      const ask = { _tag: "Publish", message: message("pay") };
      // who asked was told since that nothing was sent, and asked for another one
      channel.postMessage({
        _tag: "Ask",
        from: "other",
        call: 1,
        ask,
        at: LiveRelay.START - 30_000,
      });
      yield* pause;
      assert.deepStrictEqual([live.asked("irn_publish").length, heard], [0, []]);
      channel.postMessage({ _tag: "Ask", from: "other", call: 2, ask, at: LiveRelay.START });
      yield* until(() => live.asked("irn_publish").length === 1);
      channel.close();
    }),
  );

  it.effect("a message that a tab dies of keeps none of the next ones", () =>
    Effect.gen(function* () {
      const { second, wallet } = yield* opened;
      const heard: Array<string> = [];
      yield* second.relay.subscribe(topic, ({ message }) =>
        message === "one"
          ? Effect.die(new Error("a fault of the program"))
          : Effect.sync(() => void heard.push(message)),
      );
      yield* wallet.relay.publish(message("one"));
      yield* wallet.relay.publish(message("two"));
      yield* until(() => heard.length === 1);
    }),
  );

  it.effect("in a page that may have no locks, or no channel, each has the relay as it is", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const no = () => {
        throw new DOMException("The operation is insecure", "SecurityError");
      };
      const refuse = (name: string, on: object, value: unknown) =>
        Effect.gen(function* () {
          const before = Object.getOwnPropertyDescriptor(on, name);
          Object.defineProperty(on, name, { configurable: true, writable: true, value });
          const { relay } = yield* tab(Relay.acrossTabs(over(live, yield* store)));
          const heard = yield* Effect.exit(
            Effect.forkChild(listening(relay)).pipe(
              Effect.tap(() => pass(5)),
              Effect.map((fiber) => fiber.pollUnsafe() !== undefined),
            ),
          );
          if (before === undefined) Reflect.deleteProperty(on, name);
          else Object.defineProperty(on, name, before);
          return heard;
        });
      // One that asks again and again would never let the test go on: it is left to wait.
      let requests = 0;
      const locks = {
        request: () =>
          ++requests > 100
            ? new Promise(() => {})
            : Promise.reject(new DOMException("insecure", "SecurityError")),
      };
      assert.deepStrictEqual(yield* refuse("locks", navigator, locks), Exit.succeed(true));
      assert.deepStrictEqual(
        yield* refuse("BroadcastChannel", globalThis, function () {
          return no();
        }),
        Exit.succeed(true),
      );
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
      const { approval, uri } = yield* one.connect();
      const proposal = yield* scan(wallet.relay, uri);
      const phone = yield* proposal.approve({ namespaces: approving([1, 8453]) });
      const session = yield* approval;
      yield* Effect.orDie(phone.settled);
      // the other tab has it as soon as it looks
      const [other] = yield* two.sessions;
      assert.strictEqual(other?.topic, session.topic);

      const signs = (provider: typeof session, text: string) =>
        Effect.forkChild(
          Effect.orDie(requested(provider, { method: "personal_sign", params: [text, alice] })),
        );
      const mine = yield* signs(session, "0x00");
      const earlier = yield* phone.next;
      // An id is the time and three digits. The clock of a test stands still: in the same
      // millisecond, the two tabs would draw the same one now and then.
      yield* TestClock.adjust("1 second");
      const signing = [mine, yield* signs(other!, "0x01")];
      for (const request of [yield* phone.next, earlier]) {
        const [text] = request.params as ReadonlyArray<string>;
        yield* request.succeed(`${text}ff`);
      }
      assert.deepStrictEqual(yield* Effect.all(signing.map(Fiber.join)), ["0x00ff", "0x01ff"]);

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
