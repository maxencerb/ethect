import { Clock, Deferred, Effect, Queue } from "effect";
import type { Incoming, Relay } from "./service.ts";

interface Topic {
  /** The messages published, each until its time is over. */
  kept: Array<{ readonly message: Incoming; readonly until: number }>;
  /** What each of those who listen has to read, in order. */
  readonly inboxes: Set<Queue.Queue<Incoming | Deferred.Deferred<void>>>;
}

/**
 * A relay in this process. It gives each message to everyone who listens to its topic, and to
 * whoever listens later, for as long as the message lasts. It does not know its clients, so it
 * keeps a message that was read, and gives a side what it published itself.
 */
export const make: Effect.Effect<Relay["Service"]> = Effect.sync(() => {
  const topics = new Map<string, Topic>();
  const of = (name: string): Topic => {
    const known = topics.get(name) ?? { kept: [], inboxes: new Set() };
    topics.set(name, known);
    return known;
  };
  return {
    id: Effect.succeed("memory"),
    publish: ({ topic: name, message, tag, ttl }) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const topic = of(name);
        const published = { topic: name, message, tag, publishedAt: Math.floor(now / 1000) };
        topic.kept = topic.kept.filter(({ until }) => until > now);
        topic.kept.push({ message: published, until: now + ttl * 1000 });
        for (const inbox of topic.inboxes) Queue.offerUnsafe(inbox, published);
      }),
    subscribe: (name, receive) =>
      Effect.gen(function* () {
        const inbox = yield* Queue.unbounded<Incoming | Deferred.Deferred<void>>();
        const now = yield* Clock.currentTimeMillis;
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const topic = of(name);
            for (const { message, until } of topic.kept) {
              if (until > now) Queue.offerUnsafe(inbox, message);
            }
            topic.inboxes.add(inbox);
          }),
          () =>
            Effect.andThen(
              Effect.sync(() => of(name).inboxes.delete(inbox)),
              Queue.shutdown(inbox),
            ),
        );
        yield* Queue.take(inbox).pipe(
          Effect.flatMap((next) =>
            "message" in next ? receive(next) : Deferred.succeed(next, undefined),
          ),
          Effect.forever,
          Effect.forkScoped,
        );
      }),
    // a message is handed over as soon as it is published: what is left is to read it
    refresh: (name) =>
      Effect.forEach(
        of(name).inboxes,
        (inbox) => {
          const read = Deferred.makeUnsafe<void>();
          Queue.offerUnsafe(inbox, read);
          return Effect.raceFirst(Deferred.await(read), Effect.ignore(Queue.await(inbox)));
        },
        { discard: true },
      ),
  };
});
