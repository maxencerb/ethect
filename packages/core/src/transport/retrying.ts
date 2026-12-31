/**
 * What `Transport.fallback` and `Transport.weighted` share: a request goes to one member
 * first, then to the others in the order of the list as long as `while` says that a failure is
 * the node's.
 *
 * ```text
 * a member fails, and      it cools down, and the next one is asked
 * `while` says so
 * it lacks the method      the next one is asked, and it does not cool down: it is there for the rest
 * a member cooling down    is asked after those that are not, and still asked when no
 *                          other answers
 * a member answers         it cools down no more
 * every member failed      the last failure, or the `Timeout` of one that said nothing: what is
 *                          asked again after a pause is not a member that takes its whole time.
 *                          Never that one lacks the method, when another one has it
 * a filter                 the member that made it is asked, and no other. When it fails and `while`
 *                          says so, the filter is gone: the program makes another one, which the
 *                          next member has
 * a node on another        its failure is the result: no other member is asked
 * chain
 * a wallet on another      the next one is asked: its user moved it, and may move it back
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
 * not known to be a refusal is no answer: the next one is asked, unless a `while` of the program
 * says otherwise. A transaction that was not mined in the time `eth_sendRawTransactionSync` was
 * given is in the pool: nobody else is asked.
 */
import { Duration, Effect, Option } from "effect";
import { TransportError } from "../errors/TransportError.ts";
import { isTaken, isUntaken } from "./failures.ts";
import { isOfFilter, madeBy, notFound } from "./filters.ts";
import { hereOf } from "./here.ts";
import type { Strategy } from "./merged.ts";
import { isForAny, isOfNoChain, isSigned } from "./methods.ts";
import { isAway, isMismatch } from "./mismatch.ts";
import { isNodeFailure } from "./nodeFailure.ts";
import { asDuration } from "../internal/duration.ts";
import * as Now from "../internal/now.ts";
import { unserved } from "../internal/unserved.ts";
import { isRefusal, isUnknown } from "../signer/refusals.ts";
import type { Error } from "./service.ts";
import type { Member, Request, Retrying } from "./Transport.ts";

// Declared in the file of their module, `Transport`.
export type { Retrying } from "./Transport.ts";

const defaultCooldown = Duration.seconds(30);

/** What each request over a list with no member fails with, as one read from a configuration may be. */
const nobody = () =>
  new TransportError({
    reason: { _tag: "Unreachable", unsent: true },
    message:
      "There is no transport to ask: Transport.fallback or Transport.weighted was given an empty list",
  });

/**
 * A strategy that asks `first(ready)` first, `ready` being the members that are not cooling
 * down, or all of them when every one is.
 */
export const retrying = (
  options: Retrying | undefined,
  first: (ready: ReadonlyArray<Member>) => Effect.Effect<Member>,
): Strategy => {
  const cooldown = Duration.toMillis(
    Option.getOrElse(asDuration(options?.cooldown ?? defaultCooldown), () => defaultCooldown),
  );
  /**
   * Whether the next member is asked. A node on another chain is a mistake in the list, and no
   * failure of a node. A wallet there was moved by its user.
   */
  const movesOn = (error: Error, isLost = false): boolean =>
    isMismatch(error)
      ? isAway(error)
      : (options?.while?.(error) ?? (isLost || isNodeFailure(error)));

  return (members) => {
    if (members.length === 0) return () => Effect.fail(nobody());
    /** Until when each member that failed cools down, on a clock that nobody sets. */
    const until = new Map<number, number>();
    const cools = (member: Member, now: number) => {
      if (cooldown > 0) until.set(member.index, now + cooldown);
    };

    /**
     * `kept` is what a member before failed with, when it says more than what comes after it, and
     * `before` the last failure of one that may have the method.
     */
    const asked = (
      order: ReadonlyArray<Member>,
      at: number,
      request: Request,
      kept?: Error,
      before?: Error,
    ): Effect.Effect<unknown, Error> => {
      const member = order[at]!;
      const failed = (
        error: Error,
        taken: boolean,
        given: boolean,
      ): Effect.Effect<unknown, Error> => {
        // It may have what was signed. Words that nobody knows may be a refusal: they say less.
        const isSend = isSigned(request.method);
        const isLost = given && isSend && !isMismatch(error) && !isRefusal(error, request.method);
        const silent = isLost || (!isSend && error.reason._tag === "Timeout") ? error : undefined;
        const last = isLost && !isUnknown(error) ? error : (kept ?? silent);
        // It has no such method, now or later: why the others did not answer says more.
        const lacks = unserved(error);
        const heard = lacks ? before : error;
        if (!movesOn(error, isLost)) {
          return Effect.fail((isSend ? last : undefined) ?? error);
        }
        return Effect.flatMap(Now.now, (now) => {
          // a node that refuses in its own words, or lacks the method, answers all the same
          if (!(isLost && isUnknown(error)) && !lacks) cools(member, now);
          if (taken) return Effect.fail(error);
          return at + 1 < order.length
            ? asked(order, at + 1, request, last, heard)
            : Effect.fail(last ?? heard ?? error);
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

    /** Asks the member that made a filter. No other one can say anything of it. */
    const ofFilter = (request: Request): Effect.Effect<unknown, Error> => {
      const made = madeBy(members, request);
      if (made === undefined) return Effect.fail(notFound("no member of this transport made it"));
      const { member } = made;
      return Effect.catch(member.request(made.request), (error) =>
        // one that lacks the method says so: it has the filter all the same
        unserved(error) || !movesOn(error)
          ? Effect.fail(error)
          : Effect.flatMap(Now.now, (now) => {
              cools(member, now);
              return Effect.fail(
                notFound(`${member.name} made it, and does not answer: ${error.message}`),
              );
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
        if (isOfFilter(request)) return ofFilter(request);
        // Nobody cools down: the clock is not read.
        if (until.size === 0) {
          return Effect.flatMap(ordered(members), (order) => asked(order, 0, request));
        }
        return Effect.flatMap(Now.now, (now) => {
          const ready = members.filter((member) => (until.get(member.index) ?? 0) <= now);
          return Effect.flatMap(ordered(ready.length === 0 ? members : ready), (order) =>
            asked(order, 0, request),
          );
        });
      });
  };
};
