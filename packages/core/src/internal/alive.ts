/**
 * What others wait for, and whether the one who does it is still there.
 *
 * A server may run each request apart, as Cloudflare Workers do. When a visitor leaves, what their
 * request asked is never answered, and its timers never go off. Nothing is interrupted: with one runtime
 * for all requests, what it had taken, as the turn of an account to send, would be held for good.
 *
 * ```text
 * who does it      says every 6 seconds that it is alive, by a timer of its own request
 * who waits        looks at it for 7 seconds. It said nothing meanwhile: it was stopped, and is
 *                  interrupted. It gives back all that it had
 * ```
 *
 * What was interrupted never goes on, also when its answer comes after all: it does nothing with what
 * it read. One that is only slow, as a person who is asked to sign, says that it is alive.
 */
import { Effect, type Fiber, Semaphore } from "effect";

/**
 * Less than what who waits looks for: there is one in it, however late the timers of both are. So the
 * next timer is set in the very turn of the thread that said it, and the first one before anybody can
 * look. With a turn between them, a thread that is busy there for a second makes the look come first.
 */
const BEAT = "6 seconds";
const SILENCE = "7 seconds";

/** Somebody who does what others wait for. */
export interface Alive {
  readonly fiber: Fiber.Fiber<unknown, unknown>;
  /** How many times it said that it is alive. */
  beats: number;
}

/** Does something, and says all along that it is alive. `begins` is told who it is. */
export const alive = <A, E, R>(
  work: Effect.Effect<A, E, R>,
  begins: (mine: Alive) => void,
): Effect.Effect<A, E, R> =>
  Effect.withFiber((fiber) => {
    const mine: Alive = { fiber, beats: 0 };
    const beating = Effect.sleep(BEAT).pipe(
      Effect.andThen(Effect.sync(() => mine.beats++)),
      Effect.forever({ disableYield: true }),
      Effect.interruptible,
    );
    return Effect.acquireUseRelease(
      Effect.map(Effect.forkChild(beating, { startImmediately: true }), (beats) => {
        begins(mine);
        return beats;
      }),
      () => work,
      (beats) => Effect.sync(() => beats.interruptUnsafe()),
    );
  });

/** Looks once at those who do something, and interrupts who was stopped. Whether somebody was. */
export const stopped = (all: () => ReadonlyArray<Alive>): Effect.Effect<boolean> =>
  Effect.suspend(() => {
    const before = all().map((each) => ({ each, beats: each.beats }));
    return Effect.map(Effect.sleep(SILENCE), () => {
      const there = new Set(all());
      const silent = before.filter(({ each, beats }) => there.has(each) && each.beats === beats);
      for (const { each } of silent) each.fiber.interruptUnsafe();
      return silent.length > 0;
    });
  });

/** Does something when its turn comes: once there is a place for it, or as many as it `takes`. */
export type Turns = <A, E, R>(
  work: Effect.Effect<A, E, R>,
  takes?: number,
) => Effect.Effect<A, E, R>;

/** Turns for so many at a time. One who was stopped gives its turn to who waits. */
export const turns = (atOnce: number): Turns => {
  const semaphore = Semaphore.makeUnsafe(atOnce);
  const holders = new Set<Alive>();
  const held: Turns = (work) =>
    Effect.suspend(() => {
      let mine: Alive;
      const working = alive(work, (holder) => {
        mine = holder;
        holders.add(holder);
      });
      return Effect.ensuring(
        working,
        Effect.sync(() => holders.delete(mine)),
      );
    });
  return (work, takes = 1) =>
    Effect.suspend(() => {
      if (holders.size === 0) return semaphore.withPermits(takes)(held(work));
      let isWaiting = true;
      const mine = Effect.suspend(() => {
        isWaiting = false;
        return held(work);
      });
      // the last look goes on once the turn came: of several at a time, another one may be stopped
      const looking = Effect.repeat(
        stopped(() => [...holders]),
        { while: () => isWaiting },
      );
      return Effect.andThen(Effect.forkChild(looking), semaphore.withPermits(takes)(mine));
    });
};
