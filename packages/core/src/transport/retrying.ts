/**
 * What `Transport.fallback` and `Transport.weighted` share: a request goes to one member
 * first, then to the others in the order of the list while `when` says that a failure is the
 * node's.
 *
 * ```text
 * a member fails, and      it cools down, and the next one is asked
 * `when` says so
 * a member cooling down    is asked after those that are not, and still asked when no
 *                          other answers
 * a member answers         it cools down no more
 * every member failed      the last failure, or the `Timeout` of one that said nothing: what is
 *                          asked again after a pause is not a member that takes its whole time
 * a member on another      its failure is the result: no other member is asked
 * chain
 * ```
 *
 * A read goes to the next member, and so do signed bytes: they are one transaction wherever they
 * go. What a node or a wallet signs itself, a method that asks a person and one that nobody listed
 * go on only when the member certainly did not take them (`isUntaken`): a second one would sign
 * another transaction.
 */
import { Clock, Duration, Effect, Option } from "effect";
import { isUntaken } from "./failures.ts";
import { hereOf } from "./here.ts";
import type { Strategy } from "./merged.ts";
import { isForAny } from "./methods.ts";
import { isMismatch } from "./mismatch.ts";
import { isNodeFailure } from "./nodeFailure.ts";
import type { Error } from "./service.ts";
import type { Member, Request, Retrying } from "./Transport.ts";

// Declared in the file of their module, `Transport`.
export type { Retrying } from "./Transport.ts";

const defaultCooldown = Duration.seconds(30);

/**
 * A strategy that asks `first(ready)` first, `ready` being the members that are not cooling
 * down, or all of them when every one is.
 */
export const retrying = (
  options: Retrying | undefined,
  first: (ready: ReadonlyArray<Member>) => Effect.Effect<Member>,
): Strategy => {
  const when = options?.when ?? isNodeFailure;
  const cooldown = Duration.toMillis(
    Option.getOrElse(
      Duration.fromInput(options?.cooldown ?? defaultCooldown),
      () => defaultCooldown,
    ),
  );
  return (members) => {
    /** Until when each member that failed cools down, in milliseconds. */
    const until = new Map<number, number>();

    /** `late` is the failure of a member before that said nothing in time. */
    const asked = (
      order: ReadonlyArray<Member>,
      at: number,
      request: Request,
      late?: Error,
    ): Effect.Effect<unknown, Error> => {
      const member = order[at]!;
      const failed = (error: Error, taken: boolean): Effect.Effect<unknown, Error> => {
        // A member on another chain is a mistake in the list, and no failure of a node.
        if (isMismatch(error) || !when(error)) return Effect.fail(error);
        const silent = late ?? (error.reason._tag === "Timeout" ? error : undefined);
        return Effect.flatMap(Clock.currentTimeMillis, (now) => {
          if (cooldown > 0) until.set(member.index, now + cooldown);
          if (taken) return Effect.fail(error);
          return at + 1 < order.length
            ? asked(order, at + 1, request, silent)
            : Effect.fail(silent ?? error);
        });
      };
      const forAny = isForAny(request.method);
      const sent = Effect.suspend(() => member.request(request)).pipe(
        Effect.tap(() => Effect.sync(() => until.delete(member.index))),
        Effect.catch((error) => failed(error, !forAny && !isUntaken(error))),
      );
      // A member that could not say its chain was sent nothing.
      return forAny
        ? sent
        : Effect.matchEffect(hereOf(member) ?? Effect.void, {
            onFailure: (error) => failed(error, false),
            onSuccess: () => sent,
          });
    };

    /** Who is asked, in order: the first, the others that are ready, then those cooling down. */
    const ordered = (ready: ReadonlyArray<Member>) =>
      Effect.map(first(ready), (head) => [
        head,
        ...ready.filter((member) => member !== head),
        ...members.filter((member) => !ready.includes(member)),
      ]);

    return (request) =>
      Effect.suspend(() => {
        // Nobody cools down: the clock is not read.
        if (until.size === 0) {
          return Effect.flatMap(ordered(members), (order) => asked(order, 0, request));
        }
        return Effect.flatMap(Clock.currentTimeMillis, (now) => {
          const ready = members.filter((member) => (until.get(member.index) ?? 0) <= now);
          return Effect.flatMap(ordered(ready.length === 0 ? members : ready), (order) =>
            asked(order, 0, request),
          );
        });
      });
  };
};
