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
 * every member failed      the last failure
 * a member on another      its failure is the result: no other member is asked
 * chain
 * ```
 *
 * One rule more for what sends: `eth_sendRawTransaction`, `eth_sendRawTransactionSync` and
 * `eth_sendUserOperation`. A member that gave no answer may have what it was given, and then what
 * another one refuses says nothing of it: its failure stays the result, unless one after it takes
 * the same. `signer/refusals.ts` tells a refusal from no answer, here and for the signer. What is
 * not known to be a refusal is no answer: the next one is asked, unless a `when` of the program
 * says otherwise. A transaction that was not mined in the time `eth_sendRawTransactionSync` was
 * given is in the pool: nobody else is asked.
 */
import { Clock, Duration, Effect, Option } from "effect";
import { isMismatch, type Strategy } from "./merged.ts";
import { isNodeFailure } from "./nodeFailure.ts";
import { isRefusal, isUnknown } from "../signer/refusals.ts";
import type { Error } from "./service.ts";
import type { Member, Request, Retrying } from "./Transport.ts";

// Declared in the file of their module, `Transport`.
export type { Retrying } from "./Transport.ts";

/** The methods that hand over something signed, which is paid for once it is taken. */
const sends: ReadonlySet<string> = new Set([
  "eth_sendRawTransaction",
  "eth_sendRawTransactionSync",
  "eth_sendUserOperation",
]);

/** Whether the member has the transaction, and waited for its block in vain (EIP-7966). */
const isTaken = (error: Error): boolean =>
  error._tag === "RpcError" && error.reason._tag === "TransactionNotMinedInTime";

const defaultCooldown = Duration.seconds(30);

/**
 * A strategy that asks `first(ready)` first, `ready` being the members that are not cooling
 * down, or all of them when every one is.
 */
export const retrying = (
  options: Retrying | undefined,
  first: (ready: ReadonlyArray<Member>) => Effect.Effect<Member>,
): Strategy => {
  const cooldown = Duration.toMillis(
    Option.getOrElse(
      Duration.fromInput(options?.cooldown ?? defaultCooldown),
      () => defaultCooldown,
    ),
  );
  return (members) => {
    /** Until when each member that failed cools down, in milliseconds. */
    const until = new Map<number, number>();

    /** `lost` is the failure of a member before, which may have what was signed. */
    const asked = (
      order: ReadonlyArray<Member>,
      at: number,
      request: Request,
      lost?: Error,
    ): Effect.Effect<unknown, Error> => {
      const member = order[at]!;
      return member.request(request).pipe(
        Effect.tap(() => Effect.sync(() => until.delete(member.index))),
        Effect.catch((error: Error): Effect.Effect<unknown, Error> => {
          if (isTaken(error)) return Effect.fail(error);
          const isLost = sends.has(request.method) && !isRefusal(error, request.method);
          // words that nobody knows may be a refusal: they say less than no answer
          const unsure = isLost && !(lost && isUnknown(error)) ? error : lost;
          const isNext = options?.when?.(error) ?? (isLost || isNodeFailure(error));
          // A member on another chain is a mistake in the list, and no failure of a node.
          if (isMismatch(error) || !isNext) return Effect.fail(unsure ?? error);
          return Effect.flatMap(Clock.currentTimeMillis, (now) => {
            // a node that refuses in its own words answers all the same
            if (cooldown > 0 && !(isLost && isUnknown(error)))
              until.set(member.index, now + cooldown);
            return at + 1 < order.length
              ? asked(order, at + 1, request, unsure)
              : Effect.fail(unsure ?? error);
          });
        }),
      );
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
