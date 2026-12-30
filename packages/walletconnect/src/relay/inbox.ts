import { Deferred, Effect, Queue, type Scope } from "effect";

/** What one who listens to a topic has to read, in order. A mark among it is done once it is reached. */
export type Inbox<A> = Queue.Queue<A | Deferred.Deferred<void>>;

export const make = <A>(): Effect.Effect<Inbox<A>> => Queue.unbounded();

const isMark = (it: unknown): it is Deferred.Deferred<void> => Deferred.isDeferred(it);

/**
 * Has `receive` run for each thing that comes in an inbox, one at a time, and then `done`, until the
 * scope closes. One that `receive` dies of is logged and done with: it would keep all that comes
 * after it from being read.
 */
export const reading = <A>(
  inbox: Inbox<A>,
  receive: (it: A) => Effect.Effect<void>,
  done: (it: A) => Effect.Effect<void> = () => Effect.void,
): Effect.Effect<unknown, never, Scope.Scope> =>
  Queue.take(inbox).pipe(
    Effect.flatMap((it) =>
      isMark(it)
        ? Deferred.succeed(it, undefined)
        : Effect.suspend(() => receive(it)).pipe(
            Effect.catchCause((cause) =>
              Effect.logError("What reads the messages of a relay died of one", cause),
            ),
            Effect.andThen(done(it)),
          ),
    ),
    Effect.forever,
    Effect.forkScoped,
  );

/** Waits until all that is in some inboxes now was read, or nobody reads them any more. */
export const allRead = <A>(inboxes: Iterable<Inbox<A>>): Effect.Effect<void> =>
  Effect.forEach(
    [...inboxes],
    (inbox) => {
      const read = Deferred.makeUnsafe<void>();
      Queue.offerUnsafe(inbox, read);
      // an inbox that is shut down ends with an interruption, which is not of whoever waits here
      return Effect.raceFirst(Deferred.await(read), Effect.exit(Queue.await(inbox)));
    },
    { discard: true },
  );
