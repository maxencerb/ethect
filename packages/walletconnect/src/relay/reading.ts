import { Effect, Queue, type Scope } from "effect";

/**
 * Has `receive` run for each thing that comes in a queue, one at a time, and then `done`, until the
 * scope closes. One that `receive` dies of is logged and done with: it would keep all that comes
 * after it from being read.
 */
export const reading = <A>(
  queue: Queue.Queue<A>,
  receive: (it: A) => Effect.Effect<void>,
  done: (it: A) => Effect.Effect<void> = () => Effect.void,
): Effect.Effect<unknown, never, Scope.Scope> =>
  Queue.take(queue).pipe(
    Effect.flatMap((it) =>
      Effect.suspend(() => receive(it)).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("What reads the messages of a relay died of one", cause),
        ),
        Effect.andThen(done(it)),
      ),
    ),
    Effect.forever,
    Effect.forkScoped,
  );
