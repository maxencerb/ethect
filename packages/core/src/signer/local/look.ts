/**
 * The hole in the nonces of an account: a nonce the node has nothing at, below one it accepted.
 * No transaction above it is mined. A reorg makes one, and so does a node that forgets.
 *
 * ```text
 * eth_getTransactionCount(account, "pending")   the nonce the node expects next
 *   never handed out, given back, on its way    no hole
 *   accepted here                               the same bytes again: eth_sendRawTransaction
 *     accepted                                  the node had not got it: a warning, and the next nonce
 *     "already known", "nonce too low"          the node has it after all: no hole
 *     refused                                   a hole
 *   sent through a `Tx.Broadcast` of yours      the node was never given it: nothing is known
 *   anything else                               a hole: another program sent it, or a nonce above
 *                                               it was set by hand
 *
 * a hole      read again for 3 seconds: a node behind the others may only be late
 * ```
 *
 * The same bytes twice are safe. Another transaction in their place is a guess, and is left to
 * whoever sends.
 */
import { Clock, Deferred, Effect } from "effect";
import { ask } from "../../internal/ask.ts";
import { chainId as transportChainId } from "../../internal/chainId.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { sendRawTransaction } from "../../rpc/namespaces/eth/sending.ts";
import { type Error, Transport } from "../../transport/service.ts";
import { SignerError } from "../errors.ts";
import * as Counter from "./counter.ts";
import * as Refusals from "../refusals.ts";

/** A nonce the node has nothing at, with what was there when it is known. */
export interface Missing {
  readonly nonce: number;
  /** The transaction that was accepted at it, and why the node refuses it now. */
  readonly was?: Counter.Refused;
}

/** How many times a hole is looked at again before it is one, and how long apart. */
const AGAIN = 6;
const APART = "500 millis";

/** How long an answer is good for where nothing waits for one, in milliseconds. */
const GOOD_FOR = 10_000;

const place = ({ account, chainId }: Counter.Counter, nonce: number) =>
  `The nonce ${nonce} of ${account} on chain ${chainId}`;

/** Sends again what the node forgot from `count` on, in order, and gives the first nonce nothing fills. */
const refill = Effect.fnUntraced(function* (
  counter: Counter.Counter,
  count: number,
  before: number,
): Effect.fn.Return<Missing | undefined, Error, Transport> {
  for (let nonce = count; ; nonce++) {
    if (counter.taken.has(nonce)) return undefined;
    const sent = counter.sent.get(nonce);
    if (sent === undefined) return Counter.isFree(counter, nonce) ? undefined : { nonce };
    // the node was never given it, or accepted it after it was asked for its count
    if (sent.raw === undefined || sent.order > before) return undefined;
    const refused = yield* ask(sendRawTransaction(sent.raw)).pipe(
      Effect.as(undefined),
      Effect.catchTag("RpcError", (error) =>
        error.reason._tag === "LimitExceeded" ? Effect.fail(error) : Effect.succeed(error),
      ),
    );
    if (refused !== undefined) {
      const refusal = Refusals.of(refused);
      return refusal === "alreadyKnown" || refusal === "nonceTooLow"
        ? undefined
        : { nonce, was: { hash: sent.hash, refused } };
    }
    yield* Effect.logWarning(
      `${place(counter, nonce)} was free: the node did not have the transaction ${sent.hash}, and was sent it once more`,
    );
  }
});

const search = Effect.fnUntraced(function* (
  counter: Counter.Counter,
): Effect.fn.Return<Missing | undefined, Error, Transport> {
  counter.looked = yield* Clock.currentTimeMillis;
  for (let tries = 0; ; tries++) {
    const before = counter.order;
    const missing = yield* refill(counter, yield* Counter.read(counter), before);
    counter.missing = missing?.nonce;
    counter.refused = missing?.was;
    if (missing === undefined || tries === AGAIN) return missing;
    yield* Effect.sleep(APART);
  }
});

/**
 * The hole of an account, once what can be sent again was. Those who look at once share one look.
 */
export const look = (
  counter: Counter.Counter,
): Effect.Effect<Missing | undefined, Error, Transport> =>
  Transport.use((transport) => {
    if (counter.looking !== undefined) return counter.looking as ReturnType<typeof look>;
    const answer = Deferred.makeUnsafe<Missing | undefined, Error>();
    counter.looking = Deferred.await(answer);
    // The look is no caller's own: one who gives up does not take the answer from the others.
    return search(counter).pipe(
      Effect.provideService(Transport, transport),
      Effect.onExit((exit) => {
        counter.looking = undefined;
        return Deferred.done(answer, exit);
      }),
      Effect.forkDetach({ startImmediately: true }),
      Effect.andThen(Deferred.await(answer)),
    );
  });

/** A hole, as the failure of a send that would wait behind it: which nonce, and what to do. */
export const failure = (counter: Counter.Counter, { nonce, was }: Missing): SignerError => {
  const why =
    was === undefined
      ? "the node has no transaction there, and this signer sent none. Another program did, or a nonce above it was set"
      : `the node does not have the transaction ${was.hash}, and refuses it now: ${was.refused.message}`;
  return new SignerError({
    reason: "MissingNonce",
    nonce,
    message: `${place(counter, nonce)} is missing: ${why}. No transaction above it is mined. Send one at it, with fields: { nonce: ${nonce} }, or have the next one take it, with Signer.Nonces.reset`,
    ...(was !== undefined && { cause: was.refused }),
  });
};

/** Whether the last look is too old to say anything, or found a hole. */
export const isDue = (counter: Counter.Counter): Effect.Effect<boolean> =>
  Effect.map(
    Clock.currentTimeMillis,
    (now) => counter.missing !== undefined || now - counter.looked >= GOOD_FOR,
  );

/**
 * A look nobody waits for. A hole is a warning, once: what waits behind it went out already.
 * `below` is the nonce that waits, when only a hole below it matters.
 */
export const aside = (
  counter: Counter.Counter,
  below = Number.POSITIVE_INFINITY,
): Effect.Effect<void, never, Transport> =>
  look(counter).pipe(
    Effect.flatMap((missing) => {
      if (missing === undefined || missing.nonce >= below || counter.warned === missing.nonce) {
        return Effect.void;
      }
      counter.warned = missing.nonce;
      return Effect.logWarning(failure(counter, missing).message);
    }),
    // the node did not say: the next look asks again
    Effect.ignore,
  );

/** What a wait runs while a transaction of the account is in no block: at most every 10 seconds. */
export const forWaits = (counter: Counter.Counter) => ({
  look: (moved: boolean): Effect.Effect<void, never, Transport> =>
    Effect.all([isDue(counter), transportChainId]).pipe(
      Effect.flatMap(([due, chainId]) =>
        chainId === counter.chainId && (moved || due) ? aside(counter) : Effect.void,
      ),
      Effect.ignore,
    ),
  refusal: (hash: Hash.Hash) =>
    counter.refused?.hash === hash ? counter.refused.refused : undefined,
});
