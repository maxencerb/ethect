import { Effect } from "effect";
import { merged } from "./merged.ts";
import { retrying } from "./retrying.ts";
import type { Connector, Needs, ProvidesSome, Retrying } from "./Transport.ts";

/**
 * Transport: several transports for one chain, the first one asked first: the next is asked when
 * one fails, and `while` says that the failure is the node's.
 *
 * ```ts
 * base.pipe(Transport.fallback([Transport.http(url), Transport.http("https://mainnet.base.org")]));
 * ```
 *
 * A member that failed cools down: for `cooldown` (30 seconds by default) it is asked after
 * the others. When every member fails, the result is the last failure. Two come before it: the
 * `Timeout` of a member that said nothing, and the lost answer of one that may have the
 * transaction. That a member lacks the method comes after what the others say.
 *
 * A `Transport.wrap` around each member can log which one answered. Subscriptions are held by the
 * first member that can push, and by the next one when its connection is lost.
 *
 * It is a connector like its members: a chain is piped into it, and it can be a member of
 * another one.
 */
export const fallback = <const Members extends ReadonlyArray<Connector<any, any>>>(
  members: Members,
  options?: Retrying,
): Connector<Needs<ReturnType<Members[number]>>, ProvidesSome<Members>> =>
  merged(
    "fallback",
    members,
    retrying(options, (ready) => Effect.succeed(ready[0]!)),
  );
