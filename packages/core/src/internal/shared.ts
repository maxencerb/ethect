import { Context, Duration, Effect, type Exit, Fiber } from "effect";
import { Retries } from "../transport/retries.ts";
import { Timeout } from "../transport/timeout.ts";
import * as Now from "./now.ts";

/** How long an answer is on its way before the next one asks for itself, in milliseconds. */
export const LATE = 5000;

/** A question that several may ask at once: the first asks it, and all get its answer. */
export interface Shared<out A, out E, in out R> {
  /**
   * Sees that the question is asked, and gives the wait for its answer. The question has left when
   * this ends: what the caller sends next leaves after it.
   */
  readonly asked: Effect.Effect<Effect.Effect<A, E>, never, R>;
  /** The same, and waits for the answer. */
  readonly answer: Effect.Effect<A, E, R>;
  /**
   * How long the question on its way still has before it is late, at a time of `now.ts`. None when
   * none is on its way, or when it is late: who asks then asks for itself.
   */
  readonly left: (now: number) => number | undefined;
}

/**
 * Effect's `cached`, for a question to a node. Its answer is kept when `keeps` says so, and the next
 * one asks otherwise. Two things are added to it:
 *
 * ```text
 * it is nobody's own       it has the time of the node and the default tries, whatever the first one
 *                          was given, and goes on when all who asked gave up: the next one finds the
 *                          answer, where asking again each time would never get one
 * it may never be          a server that runs each request apart, as Cloudflare Workers do, stops
 * answered                 what a request asked as soon as that request is over, its timers included.
 *                          Nobody joins a question that left `late` milliseconds ago: the next one
 *                          asks again
 * ```
 */
export const shared = <A, E, R>(
  question: Effect.Effect<A, E, R>,
  keeps: (exit: Exit.Exit<A, E>) => boolean,
  late = LATE,
): Shared<A, E, R> => {
  let since: number | undefined;
  const leaving = Effect.flatMap(Now.now, (now) => {
    since = now;
    return Effect.onExit(question, () =>
      Effect.sync(() => {
        // another one may have left since
        if (since === now) since = undefined;
      }),
    );
  }).pipe(
    Effect.provideService(Retries, {}),
    Effect.updateContext((context: Context.Context<R>) => Context.omit(Timeout)(context)),
  );
  const [cached, forget] = Effect.runSync(
    Effect.cachedInvalidateWithTTL(leaving, (exit) =>
      // zero would be the date of now: set back, it is still to come
      keeps(exit) ? Duration.infinity : Duration.negativeInfinity,
    ),
  );
  const left = (now: number) =>
    since !== undefined && now - since < late ? since + late - now : undefined;
  const asked = Effect.flatMap(Now.now, (now) =>
    Effect.andThen(
      since !== undefined && left(now) === undefined ? forget : Effect.void,
      // `cached` stops what nobody waits for: this one always waits
      Effect.map(Effect.forkDetach(cached, { startImmediately: true }), Fiber.join),
    ),
  );
  return { asked, answer: Effect.flatten(asked), left };
};
