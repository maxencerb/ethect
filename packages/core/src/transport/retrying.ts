/**
 * What `Transport.fallback` and `Transport.weighted` share: a request goes to one member
 * first, then to the others in the order of the list while `when` says that a failure is the
 * node's.
 *
 * ```text
 * a member fails, and      it cools down, and the next one is asked
 * `when` says so
 * it lacks the method      the next one is asked, and it does not cool down: it is there for the rest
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
 *
 * One rule more for what sends: `eth_sendRawTransaction`, `eth_sendRawTransactionSync` and
 * `eth_sendUserOperation`. A member that gave no answer may have what it was given, and then what
 * another one refuses says nothing of it: its failure stays the result, unless one after it takes
 * the same. `signer/refusals.ts` tells a refusal from no answer, here and for the signer. What is
 * not known to be a refusal is no answer: the next one is asked, unless a `when` of the program
 * says otherwise. A transaction that was not mined in the time `eth_sendRawTransactionSync` was
 * given is in the pool: nobody else is asked.
 *
 * And one for `pimlico_getUserOperationStatus`, which asks Alto where an operation is: it waits at
 * the one member that took it. After a member that does not take the question, however it says so,
 * the next one is asked, and nobody cools down. Any other failure stays the result, unless a member
 * after it answers: the operation may wait there.
 */
import { Clock, Duration, Effect, Option } from "effect";
import { isTaken, isUntaken } from "./failures.ts";
import { hereOf } from "./here.ts";
import type { Strategy } from "./merged.ts";
import { isForAny, isOfNoChain } from "./methods.ts";
import { isAway, isMismatch } from "./mismatch.ts";
import { isNodeFailure } from "./nodeFailure.ts";
import { unserved } from "../internal/unserved.ts";
import { isRefusal, isUnasked, isUnknown } from "../signer/refusals.ts";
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

/** What only the bundler that took an operation can say: the operation waits there. */
const ofOne: ReadonlySet<string> = new Set(["pimlico_getUserOperationStatus"]);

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

    /** `kept` is what a member before failed with, when it says more than what comes after it. */
    const asked = (
      order: ReadonlyArray<Member>,
      at: number,
      request: Request,
      kept?: Error,
    ): Effect.Effect<unknown, Error> => {
      const member = order[at]!;
      const failed = (
        error: Error,
        taken: boolean,
        given: boolean,
      ): Effect.Effect<unknown, Error> => {
        // It may have what was signed. Words that nobody knows may be a refusal: they say less.
        const isSend = sends.has(request.method);
        const isLost = given && isSend && !isMismatch(error) && !isRefusal(error, request.method);
        const isOfOne = ofOne.has(request.method);
        const isPassed = isOfOne && isUnasked(error, request.method);
        const isSilent = isOfOne
          ? !isPassed
          : isLost || (!isSend && error.reason._tag === "Timeout");
        const last = isLost && !isUnknown(error) ? error : (kept ?? (isSilent ? error : undefined));
        // A node on another chain is a mistake in the list, and no failure of a node. A wallet there
        // was moved by its user: the next member is asked.
        const isNext = isMismatch(error)
          ? isAway(error)
          : (options?.when?.(error) ?? (isLost || isPassed || isNodeFailure(error)));
        if (!isNext) {
          return Effect.fail((isSend || isOfOne ? last : undefined) ?? error);
        }
        return Effect.flatMap(Clock.currentTimeMillis, (now) => {
          // a node that refuses in its own words, or lacks the method, answers all the same
          const isAnswer = (isLost && isUnknown(error)) || isPassed || unserved(error);
          if (cooldown > 0 && !isAnswer) {
            until.set(member.index, now + cooldown);
          }
          if (taken) return Effect.fail(error);
          return at + 1 < order.length
            ? asked(order, at + 1, request, last)
            : Effect.fail(last ?? error);
        });
      };
      const forAny = isForAny(request.method);
      const sent = Effect.suspend(() => member.request(request)).pipe(
        Effect.tap(() => Effect.sync(() => until.delete(member.index))),
        Effect.catch((error) =>
          isTaken(error) ? Effect.fail(error) : failed(error, !forAny && !isUntaken(error), true),
        ),
      );
      // A member that could not say its chain was sent nothing.
      return forAny
        ? sent
        : Effect.matchEffect(hereOf(member) ?? Effect.void, {
            // a wallet elsewhere is still the one to ask to move
            onFailure: (error) =>
              isAway(error) && isOfNoChain(request.method) ? sent : failed(error, false, false),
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
