import { Effect, Option, Stream } from "effect";
import * as Pushed from "../../internal/pushed.ts";
import { logs } from "../../rpc/namespaces/eth/subscribe.ts";
import type { Subscriptions, Transport } from "../../transport/service.ts";
import type { Asked, Source } from "../Source.ts";
import { installed } from "./filter.ts";
import type { Failure } from "../reading.ts";
import * as Given from "./given.ts";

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
 */
const pushed = (
  asked: Asked,
  given: Given.Given,
): Stream.Stream<Given.Told, Failure, Transport> => {
  const { fromBlock: _, ...criteria } = asked;
  const filtered = Stream.suspend(() => installed(asked, given));

  const over = (subscriptions: Subscriptions["Service"]) =>
    Pushed.opened(subscriptions, logs, criteria).pipe(
      Stream.switchMap((pushes) => Pushed.untilItGoes(Given.readThen(asked, given, pushes))),
      // a node that does not push is asked through a filter instead
      Stream.catchTag("Refused", () => filtered),
    );

  return Stream.unwrap(
    Effect.map(Pushed.pusher, Option.match({ onNone: () => filtered, onSome: over })),
  );
};

/** `eth_subscribe`: pushed by the node. */
export const subscription: Source = {
  logs: (asked) =>
    Stream.suspend(() => {
      const given = Given.from(asked.fromBlock);
      return Given.each(pushed(asked, given), given);
    }),
};
