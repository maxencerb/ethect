/**
 * What the watchers of a node that pushes have in common: how a subscription of a kind is
 * taken on each connection, and what happens when the node does not push or a connection goes.
 */
import { Data, Effect, Fiber, Option, Predicate, Schedule, Stream } from "effect";
import type * as Subscription from "../rpc/Subscription.ts";
import { isGone, isRateLimited } from "../transport/failures.ts";
import { hereOf, onceHere } from "../transport/here.ts";
import { type Error, Subscriptions, Transport } from "../transport/service.ts";
import { ask } from "./ask.ts";
import { pushesNothing } from "./chain.ts";
import { decodeResult, encodeParams, trimEnd } from "./codec.ts";
import { growing } from "./growing.ts";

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
const refusesToPush = (error: Error): boolean =>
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
 * What a node pushes, and what a look finds while it pushes nothing. A node may take a subscription,
 * push nothing under it for an hour or for good, and never say so.
 *
 * A look waits, asks the node, and gives what it found, or nothing. It is made again until something is
 * pushed, and `looks` starts over from there.
 *
 * Nothing pushed is late or lost for a look: the two are waited for together, and what is pushed goes
 * first. The wait begins once all that was pushed is taken, so a program that is slow does not make the
 * node look silent.
 */
export const orFound = <A, E, R, R2>(
  pushes: Stream.Stream<A, E, R>,
  looks: () => Effect.Effect<A | undefined, never, R2>,
): Stream.Stream<A, E, R | R2> =>
  Stream.transformPull(pushes, (pull, scope) =>
    Effect.sync(() => {
      let next: Fiber.Fiber<Effect.Success<typeof pull>, Effect.Error<typeof pull>> | undefined;
      let look: ReturnType<typeof looks> | undefined;
      return Effect.gen(function* () {
        next ??= yield* Effect.forkIn(pull, scope, { startImmediately: true });
        look ??= looks();
        const found = yield* Effect.raceFirst(
          Effect.as(Fiber.await(next), undefined),
          Effect.repeat(look, { until: Predicate.isNotUndefined }),
        );
        const pushed = next.pollUnsafe();
        if (pushed === undefined) return [found!] as const;
        next = look = undefined;
        return yield* pushed;
      });
    }),
  );

/** When what found no connection is done again: after 250 ms, twice as long each time, up to 5 s. */
const pauses = growing("250 millis", "5 seconds");

/**
 * What is done on a connection ends with it. A request the connection failed by going is no
 * failure of who watches: the next connection does it again, and this one is left then.
 *
 * It is done again on this one too, after a pause. What is read may go another way than what is
 * pushed, as with an HTTP transport beside a socket: the socket then stands, and no connection
 * comes to replace it.
 */
export const untilItGoes = <A, E extends { readonly _tag: string }, R>(
  onOneConnection: Stream.Stream<A, E, R>,
): Stream.Stream<A, E, R> =>
  Stream.retry(
    onOneConnection,
    // a failure that is none of the transport's is never one of a connection
    Schedule.while(
      Schedule.setInputType<E>()(pauses),
      ({ input }) => input._tag === "TransportError" && isGone(input as unknown as Error),
    ),
  );
