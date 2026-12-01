import { Data, Effect, Option, Stream } from "effect";
import { ask } from "../../internal/ask.ts";
import { logs } from "../../rpc/namespaces/eth/subscribe.ts";
import type * as Log from "../../rpc/shapes/chain/Log.ts";
import { type Error, Subscriptions, type Transport } from "../../transport/service.ts";
import type { Asked, Source } from "../Source.ts";
import { installed } from "./filter.ts";
import * as Given from "./given.ts";

// A node that answers `eth_subscribe` with an error, or with what is no answer, does not push:
// most wallets, behind a provider that takes subscriptions and has none.
const refusesToPush = (error: Error) =>
  error._tag === "RpcError" || error.reason._tag === "MalformedResponse";

/** How the logs of a node that does not push end. */
class Refused extends Data.TaggedError("Refused") {}

/**
 * The logs a node pushes.
 *
 * - On each connection, the first one too, what the socket did not carry is
 *   read: the logs of the last blocks read and of every block since. What the
 *   node pushes meanwhile waits.
 * - Nothing says when the node took the subscription, and blocks are mined
 *   until it has. The first log it pushes shows that it has: the same is read
 *   once more before that log is given.
 * - A transport that cannot push, or a node that refuses the subscription, is
 *   asked through a filter instead.
 */
const pushed = (asked: Asked, given: Given.Given): Stream.Stream<Log.Log, Error, Transport> => {
  const { fromBlock: _, ...criteria } = asked;
  const filtered = Stream.suspend(() => installed(asked, given));

  const over = (subscriptions: Subscriptions["Service"]) => {
    const pushes = logs(criteria).pipe(
      Stream.provideService(Subscriptions, subscriptions),
      // a log that does not read is a failure of the transport, as for a call
      Stream.catch((error) => Stream.fromEffect(ask(Effect.fail(error)))),
      Stream.catchIf(refusesToPush, () => Stream.fail(new Refused())),
    );
    const missed = given.missed(criteria);
    const connection = Stream.unwrap(
      Effect.map(Stream.toQueue(pushes, { capacity: "unbounded" }), (waiting) =>
        Stream.concat(
          Stream.fromIterableEffect(missed),
          Stream.fromQueue(waiting).pipe(
            Stream.mapAccumEffect(
              () => true,
              (first, log) =>
                first
                  ? Effect.map(
                      missed,
                      // what the chain took back goes before what replaced it
                      (logs) =>
                        [false, log.removed === true ? [log, ...logs] : [...logs, log]] as const,
                    )
                  : Effect.succeed([false, [log]] as const),
            ),
          ),
        ),
      ),
    ).pipe(
      // the connection went while what it missed was read: the next one reads it
      Stream.catchReasons("TransportError", {
        ConnectionLost: () => Stream.never,
        Unreachable: () => Stream.never,
      }),
    );
    return subscriptions.connections.pipe(
      Stream.switchMap(() => connection),
      Stream.catchTag("Refused", () => filtered),
    );
  };

  return Stream.unwrap(
    Effect.map(
      Effect.serviceOption(Subscriptions),
      Option.match({ onNone: () => filtered, onSome: over }),
    ),
  );
};

/** `eth_subscribe`: pushed by the node. */
export const subscription: Source = {
  logs: (asked) =>
    Stream.suspend(() => {
      const given = Given.from(asked.fromBlock);
      return Stream.filter(pushed(asked, given), given.fresh);
    }),
};
