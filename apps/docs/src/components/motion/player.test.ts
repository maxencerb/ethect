import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Queue, Stream, SubscriptionRef } from "effect";

import { Browser } from "../../client/browser.ts";
import * as Player from "./player.ts";

const { Message } = Player;

// Two cases: four stages of 3 s, and two stages of 3 s.
const config: Player.Config = {
  tracks: [
    { duration: 12, starts: [0, 3, 6, 9] },
    { duration: 6, starts: [0, 3] },
  ],
  preserveTime: false,
};

const apply = (messages: ReadonlyArray<Player.Message>, model = Player.init(config, 0)) =>
  messages.reduce((model, message) => Player.update(config, model, message), model);

describe("update", () => {
  it("plays to the end and offers a replay", () => {
    const model = apply([
      Message.Toggle(),
      Message.Frame({ seconds: 5 }),
      Message.Frame({ seconds: 8 }),
    ]);
    assert.deepStrictEqual([model.time, model.playing], [12, false]);
    const replay = apply([Message.Toggle()], model);
    assert.deepStrictEqual([replay.time, replay.playing], [0, true]);
  });

  it("plays at the chosen speed", () => {
    const model = apply([
      Message.Speed({ rate: 2 }),
      Message.Toggle(),
      Message.Frame({ seconds: 1.5 }),
    ]);
    assert.strictEqual(model.time, 3);
  });

  it("plays a stage to the next stage's start and keeps showing it", () => {
    const model = apply([Message.Step({ stage: 1 }), Message.Frame({ seconds: 10 })]);
    assert.deepStrictEqual([model.time, model.playing, model.stop], [6, false, 6]);
    // Resting at the next stage's start still shows stage 1.
    assert.strictEqual(Player.stage(config, model), 1);
    // Play again: the stop is forgotten and the track plays on.
    const resumed = apply([Message.Toggle(), Message.Frame({ seconds: 1 })], model);
    assert.deepStrictEqual([resumed.time, resumed.playing, resumed.stop], [7, true, undefined]);
  });

  it("steps from the stage shown", () => {
    const second = apply([Message.Step({ stage: 1 }), Message.Frame({ seconds: 10 })]);
    assert.strictEqual(apply([Message.Next()], second).time, 6);
    assert.strictEqual(apply([Message.Previous()], second).time, 0);
    assert.strictEqual(apply([Message.Repeat()], second).time, 3);
    // No stage before the first.
    assert.deepStrictEqual(apply([Message.Previous()]), Player.init(config, 0));
  });

  it("pauses while the slider is held and jumps where it is moved", () => {
    const model = apply([Message.Toggle(), Message.Hold(), Message.Seek({ time: 7.25 })]);
    assert.deepStrictEqual([model.time, model.playing], [7.25, false]);
    assert.strictEqual(apply([Message.Seek({ time: 99 })]).time, 12);
  });

  it("restarts a playing case on its own track, from the start", () => {
    const model = apply([
      Message.Toggle(),
      Message.Frame({ seconds: 4 }),
      Message.Choose({ path: 1 }),
    ]);
    assert.deepStrictEqual([model.path, model.time, model.playing, model.until], [1, 0, true, 6]);
  });

  it("keeps the time across cases when asked", () => {
    const keep = { ...config, preserveTime: true };
    const playing = [Message.Toggle(), Message.Frame({ seconds: 4 })].reduce(
      (model, message) => Player.update(keep, model, message),
      Player.init(keep, 0),
    );
    const model = Player.update(keep, playing, Message.Choose({ path: 1 }));
    assert.deepStrictEqual([model.path, model.time, model.playing], [1, 4, true]);
  });

  it("jumps instead of playing under reduced motion", () => {
    const reduced = apply([Message.ReducedMotion({ reduced: true })]);
    assert.deepStrictEqual([reduced.time, reduced.playing], [12, false]);
    const stepped = apply([Message.Step({ stage: 2 })], reduced);
    assert.deepStrictEqual([stepped.time, stepped.playing], [9, false]);
    assert.strictEqual(Player.stage(config, stepped), 2);
  });

  it("opens and closes the dialog", () => {
    const open = apply([Message.Expand()]);
    assert.isTrue(open.expanded);
    assert.isFalse(apply([Message.Expand()], open).expanded);
    assert.isFalse(apply([Message.Collapse()], open).expanded);
  });
});

/** A browser whose frames the test sends, on a page that is visible. */
const fakeBrowser = Effect.gen(function* () {
  const frames = yield* Queue.unbounded<number>();
  const onScreen = yield* SubscriptionRef.make(true);
  const layer = Layer.succeed(Browser, {
    frames: Stream.fromQueue(frames),
    reducedMotion: Stream.concat(Stream.succeed(false), Stream.never),
    pageVisible: Stream.concat(Stream.succeed(true), Stream.never),
    onScreen: () => SubscriptionRef.changes(onScreen),
  });
  return { frames, onScreen, layer };
});

/** Waits until the Model satisfies `predicate`. */
const until = (
  model: SubscriptionRef.SubscriptionRef<Player.Model>,
  predicate: (model: Player.Model) => boolean,
) => SubscriptionRef.changes(model).pipe(Stream.filter(predicate), Stream.runHead);

describe("run", () => {
  it.effect("advances on frames while playing and seen, and only then", () =>
    Effect.gen(function* () {
      const browser = yield* fakeBrowser;
      const input = yield* Queue.unbounded<Player.Message>();
      const running: Array<boolean> = [];
      const model = yield* Player.run(config, 0, Stream.fromQueue(input), {
        seen: {} as Element,
        running: (value) => running.push(value),
      }).pipe(Effect.provide(browser.layer));

      // Paused: a frame is not read.
      yield* until(model, (model) => !model.reduced && !model.playing);
      yield* Queue.offer(input, Message.Toggle());
      yield* until(model, (model) => model.playing);
      yield* Queue.offerAll(browser.frames, [1, 1.5]);
      yield* until(model, (model) => model.time === 2.5);

      // Scrolled away: frames stop, and resume when it is back.
      yield* SubscriptionRef.set(browser.onScreen, false);
      yield* Effect.yieldNow;
      yield* SubscriptionRef.set(browser.onScreen, true);
      yield* Queue.offer(browser.frames, 0.5);
      const after = yield* until(model, (model) => model.time === 3);
      assert.isTrue(after._tag === "Some");
      assert.deepStrictEqual(running.slice(0, 3), [false, true, false]);
    }).pipe(Effect.scoped),
  );
});
