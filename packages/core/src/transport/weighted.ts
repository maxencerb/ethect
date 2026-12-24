import { Effect, Random } from "effect";
import { merged } from "./merged.ts";
import { retrying } from "./retrying.ts";
import type { Connector, Member, Needs, Provides, Retrying } from "./Transport.ts";

/**
 * Transport: several transports for one chain, each with a weight: a request goes to a member drawn
 * at random, a member of weight 3 three times as often as one of weight 1. When it fails, and
 * `when` says that the failure is the node's, the others are asked in the order of the list.
 *
 * ```ts
 * mainnet.pipe(
 *   Transport.weighted([
 *     [Transport.http(main), 3],
 *     [Transport.http(backup), 1],
 *   ]),
 * );
 * ```
 *
 * A member that failed cools down: for `cooldown` (30 seconds by default) it is not drawn,
 * and is asked after the others. A weight of zero or less is never drawn: such a member is
 * only asked when another one failed. The draw reads Effect's `Random`: `Random.withSeed`
 * makes it the same on every run.
 *
 * Subscriptions are held by the first member that can push, and by the next one when its
 * connection is lost: they are not shared by weight.
 */
export const weighted = <const Members extends ReadonlyArray<Connector<any, any>>>(
  members: { readonly [K in keyof Members]: readonly [connector: Members[K], weight: number] },
  options?: Retrying,
): Connector<Needs<ReturnType<Members[number]>>, Provides<ReturnType<Members[number]>>> => {
  const pairs = members as ReadonlyArray<readonly [Connector<any, any>, number]>;
  // A weight that is no positive number counts for nothing.
  const weights = pairs.map(([, weight]) => (weight > 0 && Number.isFinite(weight) ? weight : 0));
  const draw = (ready: ReadonlyArray<Member>): Effect.Effect<Member> => {
    const total = ready.reduce((sum, member) => sum + weights[member.index]!, 0);
    if (total === 0) return Effect.succeed(ready[0]!);
    return Effect.map(Random.next, (drawn) => {
      let left = drawn * total;
      for (const member of ready) {
        left -= weights[member.index]!;
        if (left < 0) return member;
      }
      // Only a rounding of the sum leads here: the last member that can be drawn.
      return ready.findLast((member) => weights[member.index]! > 0)!;
    });
  };
  return merged(
    "weighted",
    pairs.map(([connector]) => connector) as unknown as Members,
    retrying(options, draw),
  );
};
