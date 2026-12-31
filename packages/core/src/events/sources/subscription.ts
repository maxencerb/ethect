import { Effect, Option, Stream } from "effect";
import * as Pushed from "../../internal/pushed.ts";
import { logs } from "../../rpc/namespaces/eth/subscribe.ts";
import type { Error, Subscriptions, Transport } from "../../transport/service.ts";
import { numberOf } from "../blocks.ts";
import { isAsked } from "../criteria.ts";
import { between } from "../range.ts";
import type { Asked, Source } from "../Source.ts";
import { installed } from "./filter.ts";
import { type Failure, near } from "../reading.ts";
import * as Given from "./given.ts";

/** How long a node pushes no log before it is asked whether it has one, in milliseconds: at first. */
const QUIET = 60_000;

/** The same, at the most. */
const QUIETEST = 600_000;

/**
 * The logs a node pushes.
 *
 * - On each connection, the first one too, what the socket did not carry is
 *   read once the node has the subscription. Nothing is mined between that
 *   read and the subscription: what the node pushes from its answer on waits,
 *   and comes after.
 * - A connection that goes while this is read leaves it to the next one.
 * - A transport that cannot push, or a node that refuses the subscription, is
 *   asked through a filter instead.
 * - So is a node that takes the subscription and does not push a log that it has. No log for an hour
 *   is no proof: most events are rare. So a node that pushed none for a minute is asked for those of
 *   the blocks since the last look, `eth_blockNumber` then `eth_getLogs`, and again after twice as
 *   long each time, up to ten minutes. The last 16 blocks are left out: it may be about to push them.
 *   The log says it once, as a warning: events came late, and another node or source has them on time.
 */
const pushed = (
  asked: Asked,
  given: Given.Given,
): Stream.Stream<Given.Told, Failure, Transport> => {
  const { fromBlock: _, ...criteria } = asked;
  const filtered = Stream.suspend(() => installed(asked, given));

  /** The looks at a node that pushes nothing, from a block on. One that fails says nothing. */
  const looksFrom = (first: bigint) => {
    let from = first;
    return () => {
      let wait = QUIET;
      return Effect.gen(function* () {
        yield* Effect.sleep(wait);
        wait = Math.min(wait * 2, QUIETEST);
        const toBlock = (yield* numberOf("latest")) - near;
        const fromBlock = from > given.floor() ? from : given.floor();
        if (fromBlock > toBlock) return undefined;
        const logs = yield* between(criteria, fromBlock, toBlock);
        // one may still wait for a slow program: it is taken before this is
        if (!given.has(logs)) return { untold: logs };
        from = toBlock + 1n;
        return undefined;
      }).pipe(Effect.orElseSucceed(() => undefined));
    };
  };

  const over = (subscriptions: Subscriptions["Service"]) =>
    Pushed.opened(subscriptions, logs, criteria).pipe(
      Stream.switchMap((pushes) => {
        const told: Stream.Stream<Given.Told, Error> = Stream.filter(pushes, isAsked(criteria));
        return Pushed.untilItGoes(
          Given.readThen(asked, given, (first) => Pushed.orFound(told, looksFrom(first))),
        );
      }),
      // a node that does not push is asked through a filter instead
      Stream.catchTag("Refused", () => filtered),
    );

  let isSaid = false;
  return Stream.unwrap(
    Effect.gen(function* () {
      const pushes = yield* Pushed.pusher;
      if (Option.isNone(pushes)) return filtered;
      if (!given.isSilent()) return over(pushes.value);
      if (!isSaid) {
        isSaid = true;
        yield* Effect.logWarning(
          "The node took `eth_subscribe` and did not push an event that it has: it is asked from now on. With `Ev.filter` as `Ev.Source` it is asked from the start",
        );
      }
      return filtered;
    }),
  );
};

/** `eth_subscribe`: pushed by the node. */
export const subscription: Source = Given.source(pushed);
