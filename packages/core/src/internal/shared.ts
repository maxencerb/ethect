import { Context, Deferred, Effect, type Exit } from "effect";
import { Retries } from "../transport/retries.ts";
import { Timeout } from "../transport/timeout.ts";

/**
 * One question that several ask at once. The first one sends it, and it is nobody's own: who
 * gives up does not take the answer from the others, and it has the time of the node and the
 * default tries, whatever the first one was given. An answer that `keeps` is given to all who come after. With
 * any other, the next one asks again.
 *
 * It gives what waits for the answer, once the question has left.
 */
export const shared = <A, E, R>(
  question: Effect.Effect<A, E, R>,
  keeps: (exit: Exit.Exit<A, E>) => boolean,
): Effect.Effect<Effect.Effect<A, E>, never, R> => {
  let answer: Effect.Effect<A, E> | undefined;
  return Effect.suspend(() => {
    if (answer !== undefined) return Effect.succeed(answer);
    const said = Deferred.makeUnsafe<A, E>();
    const waiting = Deferred.await(said);
    answer = waiting;
    return question.pipe(
      Effect.provideService(Retries, {}),
      Effect.updateContext((context: Context.Context<R>) => Context.omit(Timeout)(context)),
      Effect.onExit((exit) => {
        if (!keeps(exit)) answer = undefined;
        return Deferred.done(said, exit);
      }),
      Effect.forkDetach({ startImmediately: true }),
      Effect.as(waiting),
    );
  });
};
