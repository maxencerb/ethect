/**
 * The calls that one answer of a server failed, as a batch it refused. They are asked again
 * together, so that they leave as one batch again: a pause of its own for each, or a timer of its
 * own, would send as many requests as there were calls.
 *
 * ```text
 * the random part of a pause    drawn once for the answer
 * the end of a pause            the first timer that rings wakes all who wait as long
 * ```
 *
 * A call that left on its own has a pause of its own.
 */
import { Deferred, Duration, Effect, Random } from "effect";
import type { Error } from "./service.ts";

interface Answer {
  factor: number | undefined;
  /** Who waits, by how long, in milliseconds. */
  readonly pauses: Map<number, Deferred.Deferred<void>>;
}

const answers = new WeakMap<Error, Answer>();

/** Says that these failures came in one answer. */
export const oneAnswer = (errors: ReadonlyArray<Error>): void => {
  const answer: Answer = { factor: undefined, pauses: new Map() };
  for (const error of errors) answers.set(error, answer);
};

/** A pause after `error`, up to a fifth shorter or longer. */
export const spread = (duration: Duration.Duration, error: Error) =>
  Effect.map(Random.next, (random) => {
    const drawn = 0.8 + 0.4 * random;
    const answer = answers.get(error);
    return Duration.times(duration, answer === undefined ? drawn : (answer.factor ??= drawn));
  });

/** Waits with the calls that failed in the same answer. What is left to wait after it. */
export const pause = (
  duration: Duration.Duration,
  error: Error,
): Effect.Effect<Duration.Duration> => {
  const answer = answers.get(error);
  if (answer === undefined) return Effect.succeed(duration);
  const millis = Duration.toMillis(duration);
  const woken = answer.pauses.get(millis) ?? Deferred.makeUnsafe<void>();
  answer.pauses.set(millis, woken);
  // Each has its timer: who gives up takes nothing from the others.
  return Effect.raceFirst(
    Deferred.await(woken),
    Effect.flatMap(Effect.sleep(duration), () => {
      answer.pauses.delete(millis);
      return Deferred.succeed(woken, undefined);
    }),
  ).pipe(Effect.as(Duration.zero));
};
