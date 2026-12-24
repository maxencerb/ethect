/**
 * The `Subscriptions` of a merged transport. A subscription is held by one member at a time:
 *
 * ```text
 * at first              the first member whose connection is there
 * its connection is     the next member in the list that has one, and round to the first
 * lost, or its node
 * fails
 * none has one          the first that gets one
 * ```
 *
 * A member is left when its connection is gone and no new one came at once: a socket that
 * reconnects right away keeps its subscriptions. There is no way back to an earlier member
 * while the one that holds a subscription is well: a node that comes and goes would move
 * every subscription each time.
 */
import { Effect, Stream } from "effect";
import type { Here } from "./here.ts";
import * as Liveness from "./liveness.ts";
import { isMismatch } from "./mismatch.ts";
import { isNodeFailure } from "./nodeFailure.ts";
import type { Error, Opened, Subscriptions } from "./service.ts";
import { remade, remaking } from "./through.ts";

/** `pusher`, whose subscriptions are taken once its chain is known to be the right one. */
export const onceHere = (
  pusher: Subscriptions["Service"],
  here: Here,
): Subscriptions["Service"] => {
  const after = <A>(stream: Stream.Stream<A, Error>) => Stream.unwrap(Effect.as(here, stream));
  return Liveness.mark(
    remaking(
      {
        opened: (params) => after(pusher.opened(params)),
        subscribe: (params) => after(pusher.subscribe(params)),
      },
      (through) => onceHere(remade(pusher, through), here),
    ),
    Liveness.of(pusher),
  );
};

/** One `Subscriptions` over those of the members that can push, in the order of the list. */
export const heldBy = (
  pushers: ReadonlyArray<Subscriptions["Service"]>,
): Subscriptions["Service"] => {
  const opened = (params: ReadonlyArray<unknown>): Stream.Stream<Opened, Error> =>
    Stream.suspend(() => {
      /** The members whose node will not take this subscription again, and why. */
      const closed = new Map<number, Error>();
      /** Where the next holder is looked for: after the last one. */
      let from = 0;
      let last: Error | undefined;

      /** The next member to hold the subscription. It fails when none is left. */
      const next = Effect.suspend(() => {
        const open = pushers
          .map((_, offset) => (from + offset) % pushers.length)
          .filter((index) => !closed.has(index));
        if (open.length === 0 && last !== undefined) return Effect.fail(last);
        const up = open.find((index) => Liveness.of(pushers[index]!).isUp());
        return up !== undefined
          ? Effect.succeed(up)
          : Effect.raceAll(open.map((index) => Effect.as(Liveness.of(pushers[index]!).up, index)));
      });

      /** The subscription on one member, for as long as its connection is there. */
      const held = Stream.unwrap(
        Effect.map(next, (index) => {
          const pusher = pushers[index]!;
          from = index + 1;
          return pusher.opened(params).pipe(
            Stream.interruptWhen(Liveness.of(pusher).down),
            Stream.catch((error) => {
              // What another node answers the same way is the answer, and a member on another
              // chain is a mistake.
              if (!isNodeFailure(error) || isMismatch(error)) return Stream.fail(error);
              closed.set(index, error);
              last = error;
              return Stream.empty;
            }),
          );
        }),
      );
      return Stream.forever(held);
    });

  return remaking(
    {
      opened,
      subscribe: (params) => opened(params).pipe(Stream.switchMap(({ items }) => items)),
    },
    // The calls of a subscription are those of the member that holds it.
    (through) => heldBy(pushers.map((pusher) => remade(pusher, through))),
  );
};
