import { assert, describe, it } from "vite-plus/test";
import { Effect, Layer, Queue, Stream, SubscriptionRef } from "effect";

import { Browser } from "../../client/browser.ts";
import * as Clock from "./clock.ts";

describe("Clock", () => {
  it("plays to the end, then from the start again", () => {
    const end = Clock.advance(Clock.advance(Clock.play(Clock.make(12)), 5), 8);
    assert.deepStrictEqual([end.time, end.playing], [12, false]);
    const again = Clock.play(end);
    assert.deepStrictEqual([again.time, again.playing], [0, true]);
  });

  it("plays at its speed, up to where it was asked", () => {
    const fast = Clock.advance(Clock.play({ ...Clock.make(12), speed: 2 }), 1.5);
    assert.strictEqual(fast.time, 3);
    const short = Clock.advance(Clock.play(Clock.make(12), 4), 10);
    assert.deepStrictEqual([short.time, short.playing, short.until], [4, false, 4]);
  });

  it("does not move while paused, and seeks within its duration", () => {
    assert.strictEqual(Clock.advance(Clock.make(12), 3).time, 0);
    assert.strictEqual(Clock.seek(Clock.make(12), 99).time, 12);
    assert.strictEqual(Clock.seek(Clock.make(12), -1).time, 0);
  });

  it("restarts from anywhere, and toggles between playing and paused", () => {
    const middle = Clock.advance(Clock.play(Clock.make(12)), 5);
    assert.deepStrictEqual([Clock.restart(middle).time, Clock.restart(middle).playing], [0, true]);
    const paused = Clock.toggle(middle);
    assert.deepStrictEqual([paused.time, paused.playing], [5, false]);
    assert.deepStrictEqual([Clock.toggle(paused).time, Clock.toggle(paused).playing], [5, true]);
    // At the end, playing again starts over.
    const ended = Clock.advance(middle, 10);
    assert.deepStrictEqual([Clock.toggle(ended).time, Clock.toggle(ended).playing], [0, true]);
  });

  it("jumps instead of playing under reduced motion", () => {
    const reduced = Clock.reduce(Clock.make(12), true);
    assert.deepStrictEqual([reduced.time, reduced.playing], [12, false]);
    const played = Clock.play(Clock.seek(reduced, 0), 6);
    assert.deepStrictEqual([played.time, played.playing], [6, false]);
  });

  it("keeps the fields of a richer model", () => {
    const model = { ...Clock.make(12), label: "kept" };
    assert.strictEqual(Clock.advance(Clock.play(model), 1).label, "kept");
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

/** Waits until the clock satisfies `predicate`. */
const until = (
  clock: SubscriptionRef.SubscriptionRef<Clock.Clock>,
  predicate: (clock: Clock.Clock) => boolean,
) => SubscriptionRef.changes(clock).pipe(Stream.filter(predicate), Stream.runHead);

// The tests import vitest through `vite-plus/test`, the runner's own instance: `@effect/vitest` is
// linked to another copy of vitest on CI's fresh install, where its `it` finds no running suite.
describe("run", () => {
  it("advances on frames while playing and seen, and only then", () =>
    Effect.gen(function* () {
      const browser = yield* fakeBrowser;
      const changes = yield* Queue.unbounded<Clock.Change<Clock.Clock>>();
      const running: Array<boolean> = [];
      const clock = yield* Clock.run(Clock.make(12), Stream.fromQueue(changes), {
        seen: {} as Element,
        running: (value) => running.push(value),
      }).pipe(Effect.provide(browser.layer));

      // Paused: a frame is not read.
      yield* until(clock, (clock) => !clock.reduced && !clock.playing);
      yield* Queue.offer(changes, (clock) => Clock.play(clock));
      yield* until(clock, (clock) => clock.playing);
      yield* Queue.offerAll(browser.frames, [1, 1.5]);
      yield* until(clock, (clock) => clock.time === 2.5);

      // Scrolled away: frames stop, and resume when it is back.
      yield* SubscriptionRef.set(browser.onScreen, false);
      yield* Effect.yieldNow;
      yield* SubscriptionRef.set(browser.onScreen, true);
      yield* Queue.offer(browser.frames, 0.5);
      const after = yield* until(clock, (clock) => clock.time === 3);
      assert.isTrue(after._tag === "Some");
      assert.deepStrictEqual(running.slice(0, 3), [false, true, false]);
    }).pipe(Effect.scoped, Effect.runPromise));
});
