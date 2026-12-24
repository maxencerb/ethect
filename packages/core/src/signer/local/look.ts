/**
 * A look at what the node has of an account: what it forgot is sent to it again, and the nonces it
 * has nothing at are found. No transaction above one of them is mined. A reorg makes one, and so
 * does a node that forgets.
 *
 * ```text
 * eth_getTransactionCount(account, "pending")   the nonce the node expects next. From there on, at
 *                                               each nonce up to the last one of ours:
 *   on its way                                  nothing
 *   accepted here                               the same bytes again: eth_sendRawTransaction
 *     accepted, "already known", "nonce too     the node has something there. The next nonce: a node
 *     low", "replacement underpriced"           may count without its pool
 *     refused in any other way                  a gap
 *   sent through a `Tx.Broadcast` of yours      nothing: the node was never given it
 *   nothing of ours                             a gap: another program sent it, or a nonce above it
 *                                               was set by hand
 * above the first gap, nothing is sent again: it waits for that one
 *
 * a send     looks first, when it asks the node something anyway. Its bytes refused: that refusal.
 *            Nothing there: again for 3 seconds, as a node may only be late, then "MissingNonce"
 *            with nothing to ask, or a strategy of your own: beside the send, and a warning
 * a wait     every 10 seconds at most. The same gap twice in a row: a warning
 * ```
 *
 * The same bytes twice are safe for as long as nothing said that they are over: `counter.ts`.
 */
import { Clock, Effect } from "effect";
import { RpcError } from "../../errors/RpcError.ts";
import { ask } from "../../internal/ask.ts";
import { type Place, together } from "../../internal/together.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { sendRawTransaction } from "../../rpc/namespaces/eth/sending.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { SignerError } from "../errors.ts";
import * as Counter from "./counter.ts";
import * as Refusals from "./refusals.ts";

/** A nonce the node has nothing at, below one of ours, or below one that is known to be mined. */
export interface Gap {
  readonly nonce: number;
  /** What was accepted at it, and why the node refuses it now. */
  readonly refused?: { readonly hash: Hash.Hash; readonly error: RpcError };
}

/** How many times a gap is looked at again before it is one, and how long apart. */
const AGAIN = 6;
const APART = "500 millis";

/** How long a look is good for where nothing waits for one, in milliseconds. */
const GOOD_FOR = 10_000;

/** How long a warning is good for, in milliseconds. */
const WARNED_FOR = 60_000;

/** Sends a transaction to the node again. The refusal, when the node has nothing at its nonce. */
const again = (counter: Counter.Counter, nonce: number, raw: Hex.Hex) =>
  ask(sendRawTransaction(raw)).pipe(
    Effect.as(undefined),
    Effect.catchTag("RpcError", (error) => {
      // too many requests: the node said nothing of the transaction
      if (error.reason._tag === "LimitExceeded") return Effect.fail(error);
      const refusal = Refusals.of(error);
      if (refusal === "nonceTooLow") {
        Counter.mined(counter, nonce);
        Counter.forget(counter, nonce);
      }
      const isThere =
        refusal === "nonceTooLow" ||
        refusal === "alreadyKnown" ||
        refusal === "replacementUnderpriced";
      return Effect.succeed(isThere ? undefined : error);
    }),
  );

const search = Effect.fnUntraced(function* (
  counter: Counter.Counter,
): Effect.fn.Return<ReadonlyArray<Gap>, Error, Transport> {
  counter.looked = yield* Clock.currentTimeMillis;
  const count = yield* Counter.read(counter);
  const end = counter.next;
  const gaps: Array<Gap> = [];
  const back: Array<Hash.Hash> = [];
  for (let nonce = count; nonce < end; nonce++) {
    if (counter.taken.has(nonce)) continue;
    const kept = counter.sent.get(nonce);
    if (kept === undefined) gaps.push({ nonce });
    // what is above a gap waits for it, on the node or not: it is looked at once that is filled
    if (kept?.raw === undefined || gaps.length > 0) continue;
    const error = yield* again(counter, nonce, kept.raw);
    if (error === undefined) back.push(kept.hash);
    else gaps.push({ nonce, refused: { hash: kept.hash, error } });
  }
  if (back.length > 0) {
    yield* Effect.logDebug(
      `Not in the count of the node, and sent to it again: ${back.join(", ")}`,
    );
  }
  const [first] = gaps;
  if (first?.nonce !== counter.missing?.nonce) {
    counter.missing = first && { nonce: first.nonce, warned: Number.NEGATIVE_INFINITY };
  }
  return gaps;
});

/** The gaps of an account, once what can be sent again was. Those who look at once share one look. */
export const look = (
  counter: Counter.Counter,
): Effect.Effect<ReadonlyArray<Gap>, Error, Transport> => {
  const place: Place<ReadonlyArray<Gap>, Error> = {
    get: () => counter.looking as ReturnType<Place<ReadonlyArray<Gap>, Error>["get"]>,
    set: (looking) => {
      counter.looking = looking;
    },
  };
  return together(place, search(counter), () => false);
};

/** What a gap means, and what to do. */
const failure = ({ account, chainId, floor }: Counter.Counter, { nonce, refused }: Gap) => {
  if (refused !== undefined) {
    const { code, data, message, reason } = refused.error;
    return new RpcError({
      code,
      reason,
      ...(data !== undefined && { data }),
      message: `The node lost ${refused.hash} (nonce ${nonce}), and refuses it now. What you send would wait behind it. ${message}`,
    });
  }
  return new SignerError({
    reason: "MissingNonce",
    nonce,
    message:
      nonce < floor
        ? `The node expects nonce ${nonce} of ${account} on chain ${chainId}, and every nonce below ${floor} was used. It is behind, or the chain went back, and what is sent waits. If you took the chain back yourself, as Anvil.revert does, call Signer.Nonces.reset("${account}")`
        : `Nothing is at nonce ${nonce} of ${account} on chain ${chainId}, and this signer sent nothing there. What it sent above it waits. Send something at it, with fields: { nonce: ${nonce} }`,
  });
};

/** The first gap that `matters`, once a node had time to hear of what another one has. */
const lasting = Effect.fnUntraced(function* (
  counter: Counter.Counter,
  matters: (gap: Gap) => boolean,
): Effect.fn.Return<Gap | undefined, Error, Transport> {
  for (let tries = 0; ; tries++) {
    const gap = (yield* look(counter)).find(matters);
    if (gap === undefined || gap.refused !== undefined || tries === AGAIN) return gap;
    yield* Effect.sleep(APART);
  }
});

/**
 * What a send looks at before it leaves: it fails when it would wait behind a gap for good. Not
 * for a nonce it sends something at itself, in `set` or given back. Nor for one that is known to
 * be used, when the node is only behind. A gap nothing was sent at is no failure when the nonces
 * are `elsewhere`, a strategy of the program: it is said after the send.
 */
export const before = (
  counter: Counter.Counter,
  set: ReadonlyArray<number>,
  elsewhere: boolean,
): Effect.Effect<void, SignerError | Error, Transport> =>
  lasting(counter, ({ nonce, refused }) => {
    if (set.includes(nonce)) return false;
    if (refused !== undefined) return true;
    return !elsewhere && nonce >= counter.floor && !counter.holes.includes(nonce);
  }).pipe(
    Effect.flatMap((gap) => (gap === undefined ? Effect.void : Effect.fail(failure(counter, gap)))),
  );

const warn = Effect.fnUntraced(function* (counter: Counter.Counter, gap: Gap) {
  const now = yield* Clock.currentTimeMillis;
  const { missing } = counter;
  if (missing === undefined || now - missing.warned < WARNED_FOR) return;
  missing.warned = now;
  yield* Effect.logWarning(failure(counter, gap).message);
});

/** A look beside a send that has left already. A gap that lasts is a warning. */
export const beside = (counter: Counter.Counter): Effect.Effect<void, never, Transport> =>
  lasting(counter, () => true).pipe(
    Effect.flatMap((gap) => (gap === undefined ? Effect.void : warn(counter, gap))),
    // the node did not say: the next look asks again
    Effect.ignore,
  );

/** Whether the last look is too old to say anything. */
const isOld = (counter: Counter.Counter): Effect.Effect<boolean> =>
  Effect.map(Clock.currentTimeMillis, (now) => now - counter.looked >= GOOD_FOR);

/** Whether a send that did not look first has a look beside it. */
export const isDue = (counter: Counter.Counter): Effect.Effect<boolean> =>
  counter.missing === undefined ? isOld(counter) : Effect.succeed(true);

/** What a wait runs while a transaction of the account is in no block. */
export const ofWaits = Effect.fnUntraced(
  function* (counter: Counter.Counter): Effect.fn.Return<void, Error, Transport> {
    if (!(yield* isOld(counter))) return;
    const before = counter.missing?.nonce;
    const [gap] = yield* look(counter);
    if (gap !== undefined && gap.nonce === before) yield* warn(counter, gap);
  },
  // the node did not say: the next look asks again
  (looking) => Effect.ignore(looking),
);
