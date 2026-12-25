/**
 * The tabs of a wallet have one key, and send one after the other.
 *
 * ```text
 * two tabs send at once      both ask the node which nonce is next, and hear the same one. Two equal
 *                            payments are then the same bytes: the node takes them for one, and two
 *                            apps hear one hash
 * one waits for the other    it asks once the node has what the first one sent
 * the request is over first  nothing is sent: its app may have asked again
 * ```
 */
import { Clock, Effect } from "effect";
import type * as Address from "@ethect/core/Address";
import type { Refusal } from "../protocol/messages.ts";
import { alone } from "../relay/locks.ts";
import { codes, refusal } from "./codes.ts";
import type { Request } from "./service.ts";

const late = refusal(
  codes.internal,
  "The time of this request was over before the wallet sent it: nothing was sent",
  { sent: false },
);

/**
 * Sends for an account while no other tab of this wallet does, and before the request is over. A
 * page that may have no Web Locks waits for nobody.
 */
export const inTurn = <A, R>(
  { chainId, expiresAt }: Pick<Request, "chainId" | "expiresAt">,
  from: Address.Address,
  sending: Effect.Effect<A, Refusal, R>,
): Effect.Effect<A, Refusal, R> =>
  Effect.gen(function* () {
    const left = expiresAt.epochMilliseconds - (yield* Clock.currentTimeMillis);
    if (left <= 0) return yield* late;
    yield* alone(`walletconnect/wallet/send/${chainId}/${from.toLowerCase()}`).pipe(
      Effect.timeoutOrElse({ duration: left, orElse: () => Effect.fail(late) }),
    );
    return yield* sending;
  }).pipe(Effect.scoped);
