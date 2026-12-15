/**
 * The time of an animation: where it is, whether it plays, up to where, at what speed, and
 * whether the reader asked for reduced motion. Every function here is pure and keeps the rest of
 * the value it is given, so a richer Model (the player's) extends `Clock` and uses them as is.
 *
 * `run` is the program around it: it applies the caller's changes, the reduced-motion setting
 * and, while the clock plays where it can be seen, one frame per animation frame.
 */
import { Effect, Scope, Stream, SubscriptionRef } from "effect";

import { Browser } from "../../client/browser.ts";

export interface Clock {
  readonly duration: number;
  readonly time: number;
  readonly playing: boolean;
  /** Where playing stops. */
  readonly until: number;
  readonly speed: number;
  /** Reduced motion: the clock jumps where it would play. */
  readonly reduced: boolean;
}

/** A clock at the start of `duration`, paused. */
export const make = (duration: number): Clock => ({
  duration,
  time: 0,
  playing: false,
  until: duration,
  speed: 1,
  reduced: false,
});

/** Pauses at `time`, within the duration. */
export const seek = <C extends Clock>(clock: C, time: number): C => ({
  ...clock,
  playing: false,
  time: Math.max(0, Math.min(time, clock.duration)),
});

export const pause = <C extends Clock>(clock: C): C => seek(clock, clock.time);

/** Plays up to `until`, from the start if the clock is already there; jumps there when reduced. */
export const play = <C extends Clock>(clock: C, until = clock.duration): C => {
  const boundary = Math.min(clock.duration, until);
  if (clock.reduced) return seek({ ...clock, until: boundary }, boundary);
  return {
    ...clock,
    until: boundary,
    time: clock.time >= boundary ? 0 : clock.time,
    playing: true,
  };
};

/** Plays from the start, wherever the clock is. */
export const restart = <C extends Clock>(clock: C): C => play(seek(clock, 0));

/** A play button: pauses a playing clock, plays a paused one (from the start once it ended). */
export const toggle = <C extends Clock>(clock: C): C =>
  clock.playing ? pause(clock) : play(clock);

/** Moves a playing clock `seconds` on, at its speed, and stops it at `until`. */
export const advance = <C extends Clock>(clock: C, seconds: number): C => {
  if (!clock.playing) return clock;
  const time = Math.min(clock.until, clock.time + seconds * clock.speed);
  return { ...clock, time, playing: time < clock.until };
};

/** Follows the reduced-motion setting: once reduced, the clock shows its end. */
export const reduce = <C extends Clock>(clock: C, reduced: boolean): C => {
  const next = { ...clock, reduced };
  return reduced ? seek(next, next.duration) : next;
};

/** The changes `run` applies, in order: the caller's, the setting's and the frames'. */
export type Change<C extends Clock> = (clock: C) => C;

export interface RunOptions {
  /** The element whose being on screen lets the clock advance. */
  readonly seen: Element;
  /** Told when frames start and stop. */
  readonly running?: (running: boolean) => void;
}

/**
 * Runs `initial` for as long as the Scope is open, and returns it as a SubscriptionRef that the
 * caller renders. Frames are read only while the clock plays, `seen` is on screen and the page
 * is visible.
 */
export const run = <C extends Clock>(
  initial: C,
  changes: Stream.Stream<Change<C>>,
  options: RunOptions,
): Effect.Effect<SubscriptionRef.SubscriptionRef<C>, never, Browser | Scope.Scope> =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const clock = yield* SubscriptionRef.make(initial);
    const playing = SubscriptionRef.changes(clock).pipe(
      Stream.map((clock) => clock.playing),
      Stream.changes,
    );
    const frames = Stream.zipLatestAll(
      playing,
      browser.onScreen(options.seen),
      browser.pageVisible,
    ).pipe(
      Stream.map((conditions) => conditions.every(Boolean)),
      Stream.changes,
      Stream.tap((running) => Effect.sync(() => options.running?.(running))),
      Stream.switchMap((running) => (running ? browser.frames : Stream.empty)),
      Stream.map(
        (seconds): Change<C> =>
          (clock) =>
            advance(clock, seconds),
      ),
    );
    const reduced = browser.reducedMotion.pipe(
      Stream.map(
        (reduced): Change<C> =>
          (clock) =>
            reduce(clock, reduced),
      ),
    );
    yield* Stream.mergeAll([changes, reduced, frames], { concurrency: "unbounded" }).pipe(
      Stream.runForEach((change) => SubscriptionRef.update(clock, change)),
      Effect.forkScoped,
    );
    return clock;
  });
