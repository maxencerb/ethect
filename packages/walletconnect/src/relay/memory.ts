import { Clock, Effect, Queue, type Scope } from "effect";
import { endOf } from "./bounds.ts";
import { RelayError } from "./errors.ts";
import * as Inbox from "./inbox.ts";
import type { Incoming, Relay } from "./service.ts";
import * as States from "./states.ts";

interface Topic {
  /** The messages published, each until its time is over. */
  kept: Array<{ readonly message: Incoming; readonly until: number }>;
  /** What each of those who listen has to read, in order. */
  readonly inboxes: Set<Inbox.Inbox<Incoming>>;
}

/**
 * A relay in this process. It gives each message to everyone who listens to its topic, and to
 * whoever listens later, for as long as the message lasts. It does not know its clients, so it
 * keeps a message that was read, and gives a side what it published itself.
 */
export const make: Effect.Effect<Relay["Service"], never, Scope.Scope> = Effect.gen(function* () {
  const states = yield* States.make;
  states.set({ _tag: "Connected" });
  const topics = new Map<string, Topic>();
  const of = (name: string): Topic => {
    const known = topics.get(name) ?? { kept: [], inboxes: new Set() };
    topics.set(name, known);
    return known;
  };
  return {
    id: Effect.succeed("memory"),
    publish: (outgoing) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        if (now >= endOf(outgoing, now)) {
          return yield* new RelayError({
            reason: { _tag: "Unreachable" },
            message: "The time of the message was over. Nothing was sent",
          });
        }
        const { topic: name, message, tag, ttl } = outgoing;
        const topic = of(name);
        const published = { topic: name, message, tag, publishedAt: Math.floor(now / 1000) };
        topic.kept = topic.kept.filter(({ until }) => until > now);
        topic.kept.push({ message: published, until: now + ttl * 1000 });
        for (const inbox of topic.inboxes) Queue.offerUnsafe(inbox, published);
      }),
    subscribe: (name, receive) =>
      Effect.gen(function* () {
        const inbox = yield* Inbox.make<Incoming>();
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
        yield* Inbox.reading(inbox, receive);
      }),
    changes: states.stream,
    // a message is handed over as soon as it is published: what is left is to read it
    refresh: (name) => Effect.suspend(() => Inbox.allRead(of(name).inboxes)),
  };
});
