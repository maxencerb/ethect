/**
 * What the watchers of a node that pushes have in common: how a subscription of a kind is
 * taken on each connection, and what happens when the node does not push or a connection goes.
 */
import { Data, Effect, Option, Stream } from "effect";
import type * as Subscription from "../rpc/Subscription.ts";
import { isGone, isRateLimited } from "../transport/failures.ts";
import { hereOf, onceHere } from "../transport/here.ts";
import { type Error, Subscriptions, Transport } from "../transport/service.ts";
import { ask } from "./ask.ts";
import { pushesNothing } from "./chain.ts";
import { decodeResult, encodeParams, trimEnd } from "./codec.ts";

/**
 * What the transport in context pushes with. A layer only adds to what is around it, so one
 * whose node cannot push leaves the `Subscriptions` of a transport outside it in sight: those
 * are of another node, on another chain perhaps, and are not taken for its own.
 */
export const pusher = Effect.gen(function* () {
  if (pushesNothing(yield* Transport)) return Option.none<Subscriptions["Service"]>();
  return yield* Effect.serviceOption(Subscriptions);
});

/**
 * Whether a failure of `eth_subscribe` says that the node does not push: it answered with an
 * error, or with what is no answer. Most wallets do, behind a provider that takes
 * subscriptions and has none. One that is over its rate said nothing of it.
 */
export const refusesToPush = (error: Error): boolean =>
  (error._tag === "RpcError" && !isRateLimited(error)) || error.reason._tag === "MalformedResponse";

/** How the subscription of a node that does not push ends: whoever watches asks instead. */
export class Refused extends Data.TaggedError("Refused") {}

/**
 * A kind of subscription, each time the node takes it: on the connection that is open, then
 * on each one that replaces it. One is what the node pushes from its answer on, read as the
 * kind says. What is read when one comes misses nothing of what it then gives.
 *
 * It fails with `Refused` when the node does not take the subscription.
 */
export const opened = <Kind extends Subscription.Any>(
  subscriptions: Subscriptions["Service"],
  kind: Kind,
  ...args: Parameters<Kind>
): Stream.Stream<Stream.Stream<Kind["item"]["Type"], Error>, Error | Refused> => {
  const encode = encodeParams("eth_subscribe", kind.params);
  const decode = decodeResult("eth_subscribe", kind.item);
  return Stream.unwrap(
    Effect.map(ask(encode(trimEnd(args))), (params: ReadonlyArray<unknown>) =>
      subscriptions.opened([kind.kind, ...params]).pipe(
        Stream.catchIf(refusesToPush, () => Stream.fail(new Refused())),
        onceHere(hereOf(subscriptions)),
        // an item that does not read is a failure of the transport, as for a call
        Stream.map(({ items }) => Stream.mapEffect(items, (item) => ask(decode(item)))),
      ),
    ),
  );
};

/**
 * What is done on a connection ends with it. A request the connection failed by going is no
 * failure of who watches: nothing more comes of this connection, and the next one does it
 * again.
 */
export const untilItGoes = <A, R>(
  onOneConnection: Stream.Stream<A, Error, R>,
): Stream.Stream<A, Error, R> => Stream.catchIf(onOneConnection, isGone, () => Stream.never);
