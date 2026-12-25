/**
 * A look at what the node has of an account: what it forgot is sent to it again, and the nonces it
 * has nothing at are found. No transaction above one of them is mined. A reorg makes one, and so
 * does a node that forgets.
 *
 * ```text
 * eth_getTransactionCount(account, "pending")   the nonce the node expects next. From there on, at
 *                                               each nonce up to the last one of ours:
 *   on its way, or cut                          nothing. The count is read once the node said
 *                                               whether it has what was cut
 *   accepted less than ten seconds ago          nothing: a node may count without its pool
 *   accepted here                               the same bytes again: eth_sendRawTransaction
 *     accepted, "already known", "nonce too     the node has something there. The next nonce
 *     low", "replacement underpriced",
 *     one in flight at a time (EIP-7702)
 *     refused in any other way                  a gap. In words that nobody knows: once they were
 *                                               said for 3 seconds
 *     an error that is no refusal               the look ends with it: it says nothing of the bytes
 *   sent through a `Tx.Broadcast` of yours      nothing: the node was never given it
 *   sent by your program, in `Nonces.use`       the same. Nobody waits for it by its hash: below one of
 *                                               ours, it is a gap, and no send fails for that one
 *   taken by an authorization in one of ours    nothing: it goes with that one, whatever else was
 *                                               sent there. Unless that one is mined, and this nonce
 *                                               is not used. Then it is as any other.
 *                                               eth_getTransactionCount(account, "latest")
 *   nothing of ours                             a gap: another program sent it, or a nonce above it
 *                                               was set by hand
 * above the first gap, nothing is sent again: it waits for that one
 *
 * a send     looks first, when it asks the node something anyway. Its bytes refused: that refusal.
 *            Nothing there: again for 3 seconds, as a node may only be late, then MissingNonce
 *            with nothing to ask, or a strategy of your own: beside the send, and a warning
 * a wait     every 10 seconds at most. The same gap twice in a row: a warning. A minute later, when
 *            your program sent something there itself: a relay may have it
 * a look     has 10 seconds. Then it is over, and has found nothing: no send waits longer for it
 * ```
 *
 * The same bytes twice are safe for as long as nothing said that they are over: `counter.ts`.
 */
import { Effect, Exit } from "effect";
import type { RpcError } from "../../errors/RpcError.ts";
import { ask } from "../../internal/ask.ts";
import * as Now from "../../internal/now.ts";
import { reworded } from "../../internal/reworded.ts";
import { type Place, together } from "../../internal/together.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { sendRawTransaction } from "../../rpc/namespaces/eth/sending.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import { isRateLimited } from "../../transport/failures.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { SignerError } from "../errors.ts";
import * as Counter from "./counter.ts";
import { heardAgain } from "./deliver.ts";
import * as Refusals from "../refusals.ts";

/** How many times a gap is looked at again before it is one, and how long apart. */
const AGAIN = 6;
const APART = "500 millis";

/**
 * How long a look is good for where nothing waits for one, in milliseconds. A look has as long to
 * end, and what a node accepted is taken to be there for as long.
 */
const GOOD_FOR = 10_000;

/** How long a warning is good for, in milliseconds. */
const WARNED_FOR = 60_000;

/** What the node has at the nonce of what is sent to it again. */
type Found = "there" | "mined" | "taken" | RpcError;

/**
 * Sends a transaction to the node again: whether the node has that one now, or something is mined
 * at its nonce, or something else waits there. The refusal, when it has nothing there.
 */
const again = (
  counter: Counter.Counter,
  nonce: number,
  raw: Hex.Hex,
): Effect.Effect<Found, Error, Transport> =>
  // while it is asked again, the program may have sent something else at that nonce
  Effect.suspend(() =>
    counter.sent.get(nonce)?.raw === raw
      ? Effect.as(ask(sendRawTransaction(raw)), "there" as const)
      : Effect.succeed("taken" as const),
  ).pipe(
    heardAgain,
    Effect.catchTag("RpcError", (error): Effect.Effect<Found, RpcError> => {
      // too many requests, or no time: the node said nothing of the transaction
      const isSaid = Refusals.isRefusal(error, "eth_sendRawTransaction") && !isRateLimited(error);
      if (!isSaid && !Refusals.isUnknown(error)) return Effect.fail(error);
      const refusal = Refusals.of(error);
      if (refusal === "alreadyKnown") return Effect.succeed("there");
      if (refusal === "nonceTooLow") {
        Counter.mined(counter, nonce);
        return Effect.succeed("mined");
      }
      // "busy": it has another one of an account that delegates, and takes this one after it
      const isTaken = refusal === "replacementUnderpriced" || refusal === "busy";
      return Effect.succeed(isTaken ? "taken" : error);
    }),
    // nobody says whether the node has it now: the next send looks before it leaves
    Effect.tapError(() => Effect.sync(() => Counter.doubt(counter))),
  );

/** Whether the program sent something itself at a nonce, below something that the node was given. */
const isTheirs = ({ sent }: Counter.Counter, nonce: number): boolean => {
  const kept = sent.get(nonce);
  const isBelowOurs = () => [...sent].some(([at, { raw }]) => at > nonce && raw !== undefined);
  return kept !== undefined && kept.hash === undefined && isBelowOurs();
};

/**
 * Whether a nonce with nothing at it stays so until somebody sends there. Not below what is known to
 * be mined, where the node is behind, nor where one was given back: the next send takes that.
 */
const isEmpty = ({ floor, holes }: Counter.Counter, nonce: number): boolean =>
  nonce >= floor && !holes.includes(nonce);

/**
 * How many of those a look finds before it stops: nothing above the first is mined. A payment sent
 * at a nonce that is far off, a time taken for one, has a billion below it.
 */
const FOUND = 256;

const search = Effect.fnUntraced(function* (
  counter: Counter.Counter,
): Effect.fn.Return<ReadonlyArray<Counter.Gap>, Error, Transport> {
  const now = yield* Now.now;
  counter.looked = now;
  const count = yield* Counter.read(counter);
  // its answer came once it was over, and somebody looked since
  if (counter.looked !== now) return [];
  const end = counter.next;
  const gaps: Array<Counter.Gap> = [];
  const back: Array<Hash.Hash> = [];
  let empty = 0;
  for (let nonce = count; nonce < end && empty < FOUND; nonce++) {
    if (Counter.isAwaited(counter, nonce) || Counter.isCut(counter, nonce)) continue;
    const author = Counter.authorOf(counter, nonce);
    if (author !== undefined) {
      // The transaction it is in may only wait: the node counts that one, and what it authorizes
      // later. Mined, both are counted at once: a count that stops here says that it never will be.
      if (nonce > count) continue;
      const mined = yield* ask(getTransactionCount(counter.account, "latest"));
      if (mined !== nonce) continue;
      Counter.unauthorize(counter, author, nonce);
    }
    const kept = counter.sent.get(nonce);
    if (kept === undefined) {
      gaps.push({ nonce });
      if (isEmpty(counter, nonce)) empty++;
    }
    if (isTheirs(counter, nonce)) gaps.push({ nonce, isTheirs: true });
    // What is above a gap waits for it, on the node or not: it is looked at once that is filled. A
    // relay may fill that of the program at any time.
    const isBehind = gaps.some(({ isTheirs }) => !isTheirs);
    if (kept?.raw === undefined || isBehind || now - kept.at < GOOD_FOR) continue;
    const found = yield* again(counter, nonce, kept.raw);
    // Mined, it is this one most of the time, a moment ago: it stays, for a reorg. When it is
    // another one, a wait says so.
    if (found === "there" || found === "mined") kept.at = now;
    if (found === "there") back.push(kept.hash);
    if (typeof found === "object") {
      gaps.push({ nonce, refused: { hash: kept.hash, error: found } });
    }
  }
  if (back.length > 0) {
    yield* Effect.logDebug(
      `Not in the count of the node, and sent to it again: ${back.join(", ")}`,
    );
  }
  const [first] = gaps;
  const { missing } = counter;
  const warned = first?.nonce === missing?.nonce ? missing?.warned : undefined;
  // a relay takes a block or more to show what it has: the first warning waits as long as the next
  const since = first?.isTheirs ? now : Number.NEGATIVE_INFINITY;
  counter.missing = first && { ...first, warned: warned ?? since };
  return gaps;
});

/**
 * How long the look that runs still has, in milliseconds. None when none runs. Who began it may have
 * been stopped with the request it was in, and its timers too: that one never ends, and is left.
 */
const rest = (counter: Counter.Counter): Effect.Effect<number | undefined> =>
  Effect.map(Now.now, (now) => {
    const left = counter.looked + GOOD_FOR - now;
    if (left <= 0) counter.looking = undefined;
    return counter.looking && left;
  });

/**
 * The gaps of an account, once what can be sent again was. Those who look at once share one look.
 */
export const look = (
  counter: Counter.Counter,
): Effect.Effect<ReadonlyArray<Counter.Gap>, Error, Transport> => {
  const place: Place<ReadonlyArray<Counter.Gap>, Error> = {
    get: () => counter.looking as ReturnType<Place<ReadonlyArray<Counter.Gap>, Error>["get"]>,
    set: (looking) => {
      counter.looking = looking;
    },
  };
  const inTime = search(counter).pipe(
    // the node did not say: what it refused at the look before says nothing any more
    Effect.onExit((exit) =>
      Effect.sync(() => {
        if (Exit.isSuccess(exit) || counter.missing === undefined) return;
        counter.missing = Counter.unexplained(counter.missing);
      }),
    ),
    Effect.timeoutOrElse({ duration: GOOD_FOR, orElse: () => Effect.succeed([]) }),
  );
  const looking = together(place, inTime, () => false);
  return Effect.flatMap(rest(counter), (duration) =>
    duration === undefined
      ? looking
      : Effect.timeoutOrElse(looking, { duration, orElse: () => Effect.succeed([]) }),
  );
};

/** Ends with the look that runs, whatever it finds. */
export const quiet = (counter: Counter.Counter): Effect.Effect<void> =>
  Effect.flatMap(rest(counter), (duration) =>
    duration === undefined
      ? Effect.void
      : Effect.ignore(
          Effect.timeoutOrElse(counter.looking!, { duration, orElse: () => Effect.succeed([]) }),
        ),
  );

/** What a gap means, and what to do. */
const failure = (
  { account, chainId, floor }: Counter.Counter,
  { nonce, refused, isTheirs }: Counter.Gap,
) => {
  if (refused !== undefined) {
    return reworded(
      refused.error,
      (said) =>
        `The node lost ${refused.hash} (nonce ${nonce}), and refuses it now. What you send would wait behind it. ${said}. Send something else with fields: { nonce: ${nonce} } to give it up`,
    );
  }
  const fill = `send something at it, with fields: { nonce: ${nonce} }`;
  return new SignerError({
    reason: { _tag: "MissingNonce", nonce },
    message:
      nonce < floor
        ? `The node expects nonce ${nonce} of ${account} on chain ${chainId}, and every nonce below ${floor} was used. It is behind, or the chain went back, and what is sent waits. If it lasts, ${fill}. If you took the chain back yourself, as Anvil.revert does, call Signer.Nonces.reset("${account}")`
        : isTheirs
          ? `The node has nothing at nonce ${nonce} of ${account} on chain ${chainId}. Your program had that nonce from Signer.Nonces.use, and its send went well: a relay may have what it sent. What is above it waits. If it lasts, ${fill}`
          : `Nothing is at nonce ${nonce} of ${account} on chain ${chainId}, and this signer has nothing to send there again. What it sent above it waits: ${fill}`,
  });
};

/**
 * The first gap that `matters`, once a node had time to hear of what another one has. A relay has
 * more time for what the program sent itself: see {@link warn}.
 */
const lasting = Effect.fnUntraced(function* (
  counter: Counter.Counter,
  matters: (gap: Counter.Gap) => boolean,
): Effect.fn.Return<Counter.Gap | undefined, Error, Transport> {
  for (let tries = 0; ; tries++) {
    const gap = (yield* look(counter)).find(matters);
    const isKnown = gap === undefined || gap.refused !== undefined || gap.isTheirs;
    if (isKnown || tries === AGAIN) return gap;
    yield* Effect.sleep(APART);
  }
});

/**
 * What a send looks at before it leaves: it fails when it would wait behind a gap for good. Not
 * for a nonce it sends something at itself, in `set` or given back. Nor for one that is known to
 * be used, when the node is only behind, or where the program sent something itself. A gap nothing
 * was sent at is no failure when the nonces are `elsewhere`, a strategy of the program: it is said
 * after the send.
 */
export const before = (
  counter: Counter.Counter,
  set: ReadonlyArray<number>,
  elsewhere: boolean,
): Effect.Effect<void, SignerError | Error, Transport> =>
  lasting(counter, ({ nonce, refused, isTheirs }) => {
    if (set.includes(nonce) || isTheirs) return false;
    if (refused !== undefined) return true;
    return !elsewhere && isEmpty(counter, nonce);
  }).pipe(
    Effect.flatMap((gap) => (gap === undefined ? Effect.void : Effect.fail(failure(counter, gap)))),
  );

const warn = Effect.fnUntraced(function* (counter: Counter.Counter, gap: Counter.Gap) {
  const now = yield* Now.now;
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

/** Whether a nonce is missing that no relay will fill: each send looks, until it is not. */
export const isStuck = ({ missing }: Counter.Counter): boolean =>
  missing !== undefined && !missing.isTheirs;

/** Whether the last look is too old to say anything. */
const isOld = (counter: Counter.Counter): Effect.Effect<boolean> =>
  Effect.map(Now.now, (now) => now - counter.looked >= GOOD_FOR);

/** Whether a send that did not look first has a look beside it. */
export const isDue = (counter: Counter.Counter): Effect.Effect<boolean> =>
  isStuck(counter) ? Effect.succeed(true) : isOld(counter);

/** What a wait runs while a transaction of the account is in no block. */
export const ofWaits = Effect.fnUntraced(
  function* (counter: Counter.Counter): Effect.fn.Return<void, Error, Transport> {
    // a relay alone was given what is kept: the node is not asked about it
    if (!Counter.isShown(counter) || !(yield* isOld(counter))) return;
    const before = counter.missing?.nonce;
    const [gap] = yield* look(counter);
    if (gap !== undefined && gap.nonce === before) yield* warn(counter, gap);
  },
  // the node did not say: the next look asks again
  (looking) => Effect.ignore(looking),
);
