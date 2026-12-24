/**
 * What waits for the person: proposals, and requests. Each of those who read the list is given
 * everything that waits, the first one first, then each new one.
 */
import { Effect, Stream, SubscriptionRef } from "effect";

export interface Waiting<A> {
  readonly add: (one: A) => Effect.Effect<void>;
  readonly remove: (one: A) => Effect.Effect<void>;
  readonly has: (one: A) => boolean;
  readonly now: () => ReadonlyArray<A>;
  readonly all: Stream.Stream<A>;
}

export const make = <A extends object>(): Effect.Effect<Waiting<A>> =>
  Effect.map(SubscriptionRef.make<ReadonlyArray<A>>([]), (list) => {
    const now = () => SubscriptionRef.getUnsafe(list);
    const has = (one: A) => now().includes(one);
    return {
      add: (one) => SubscriptionRef.update(list, (all) => [...all, one]),
      remove: (one) => SubscriptionRef.update(list, (all) => all.filter((other) => other !== one)),
      has,
      now,
      all: Stream.suspend(() => {
        const given = new WeakSet<A>();
        return SubscriptionRef.changes(list).pipe(
          // One at a time: whoever reads the list may take minutes over each, and one that is over by
          // then is not worth a question any more.
          Stream.flatMap((all) => Stream.fromIterable(all, { chunkSize: 1 })),
          Stream.filter((one) => {
            if (given.has(one) || !has(one)) return false;
            given.add(one);
            return true;
          }),
        );
      }),
    };
  });
