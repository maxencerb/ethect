/**
 * A question that several may ask at once: the first asks it, and all get its answer.
 *
 * ```text
 * an answer is kept, or on its way    it is given, and nothing is asked
 * none                                the question is asked beside whoever came first, who may
 *                                     give up without taking the answer from the others
 * the answer                          is kept when `keeps` says so. Otherwise the next one asks
 * ```
 *
 * The answer is noted as on its way and the question started in one step. Whoever is interrupted
 * between the two would leave an answer that never comes, and all who ask later would wait for it.
 */
import { Context, Deferred, Effect, type Exit } from "effect";
import { Retries } from "../transport/retries.ts";
import { Timeout } from "../transport/timeout.ts";

/** Where an answer is kept, or the wait for one that is on its way. */
export interface Place<A, E> {
  readonly get: () => Effect.Effect<A, E> | undefined;
  /** `isDone` says whether the answer came. */
  readonly set: (answer: Effect.Effect<A, E> | undefined, isDone?: () => boolean) => void;
}

/**
 * Sees that the question is asked, and gives the wait for its answer. The question has started when
 * this ends: what the caller sends next leaves after it.
 */
export const asked = <A, E, R>(
  place: Place<A, E>,
  question: Effect.Effect<A, E, R>,
  keeps: (exit: Exit.Exit<A, E>) => boolean,
): Effect.Effect<Effect.Effect<A, E>, never, R> =>
  Effect.uninterruptible(
    Effect.suspend(() => {
      const known = place.get();
      if (known !== undefined) return Effect.succeed(known);
      const answer = Deferred.makeUnsafe<A, E>();
      const waiting = Deferred.await(answer);
      place.set(waiting, () => Deferred.isDoneUnsafe(answer));
      return question.pipe(
        // it is nobody's own: it has the time of the node and the default tries, whatever the first
        // one was given
        Effect.provideService(Retries, {}),
        Effect.updateContext((context: Context.Context<R>) => Context.omit(Timeout)(context)),
        Effect.onExit((exit) => {
          // the place may have been cleared since, and given to another question
          if (!keeps(exit) && place.get() === waiting) place.set(undefined);
          return Deferred.done(answer, exit);
        }),
        Effect.interruptible,
        Effect.forkDetach({ startImmediately: true }),
        Effect.as(waiting),
      );
    }),
  );

/** Asks the question, or gets the answer of whoever asked it before. */
export const together = <A, E, R>(
  place: Place<A, E>,
  question: Effect.Effect<A, E, R>,
  keeps: (exit: Exit.Exit<A, E>) => boolean,
): Effect.Effect<A, E, R> => Effect.flatten(asked(place, question, keeps));
