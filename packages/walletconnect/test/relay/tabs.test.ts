import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import { Context, Effect, Exit, Fiber, Latch, Layer, Scope, Stream } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { Relay } from "../../src/relay.ts";
import { start, store } from "../harness/app.ts";
import { requested, until as listed } from "../harness/ask.ts";
import { drowsy } from "../harness/clock.ts";
import * as Page from "../harness/page.ts";
import * as LiveRelay from "../harness/liveRelay.ts";
import { alice, approving, scan } from "../harness/wallet.ts";

const topic = "0a".repeat(32);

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
          yield* relay.state.pipe(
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
      const locks = {
        request: () => Promise.reject(new DOMException("insecure", "SecurityError")),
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
