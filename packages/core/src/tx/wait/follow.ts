/**
 * Following transactions into blocks, on the node. The receipts are asked for first: a
 * transaction that is in a block, as deep as asked, needs no head. Only what is left is
 * watched, with one look per head of `Block.watch`.
 *
 * ```text
 * first, with no head
 *   the receipts, together               eth_getTransactionReceipt, one per transaction
 *   all there: how deep are they?        1: nothing to ask.  n: eth_blockNumber.
 *                                        "safe", "finalized": eth_getBlockByNumber(tag)
 *   all there, and deep enough           → the receipts. No block was watched
 *
 * then, at each head, and after 15 seconds without one
 *   where each transaction stands        standing.ts. At the first head, what was read a moment
 *                                        ago stands: no receipt is asked for again, unless the
 *                                        node says there that the transaction is in a block, or
 *                                        its nonce taken
 *   one is on its way                    the wait goes on, whatever became of the others
 *   every one is in a block, dropped or  → the receipts, and what is lost and dropped
 *   lost, or waits behind one that is
 *   lost
 * ```
 */
import { Clock, Effect, Stream } from "effect";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { TxDropped, TxLost } from "../errors.ts";
import { type Confirmations, deepEnough, type Depth, isDeep, reachOf } from "./depth.ts";
import * as Receipts from "./receipts.ts";
import { shared } from "./shared.ts";
import { advance, type Followed } from "./standing.ts";
import { first, type Tick, ticks } from "./ticks.ts";

export type { Followed } from "./standing.ts";

/** What became of transactions, once none of them is on its way. */
export interface Ended {
  /** The receipt of each, in their order. None for one that is lost or dropped. */
  readonly receipts: ReadonlyArray<Receipt.Receipt | undefined>;
  /** The first one nobody can say anything of. */
  readonly lost?: TxLost | undefined;
  /** The first one whose nonce another call took. */
  readonly dropped?: TxDropped | undefined;
}

const receiptOf = ({ receipt, instead }: Followed) => (instead === undefined ? receipt : undefined);

const ended = (txs: ReadonlyArray<Followed>): Ended => {
  const places = txs.map(receiptOf);
  const receipts = places.flatMap((receipt) => receipt ?? []);
  const lost = txs.find((tx) => tx.lost !== undefined)?.lost;
  const dropped = txs.find((tx) => tx.instead !== undefined)?.instead?.dropped;
  return {
    receipts: places,
    lost: lost && new TxLost({ ...lost, receipts }),
    dropped: dropped && new TxDropped({ ...dropped, receipts }),
  };
};

/**
 * Whether none is on its way. One that waits for an earlier nonce goes nowhere when a transaction
 * of the same wait is lost: that nonce may be the lost one's.
 */
const isOver = (txs: ReadonlyArray<Followed>): boolean => {
  const isLost = txs.some((tx) => tx.lost !== undefined);
  return txs.every((tx) => tx.settled || tx.lost !== undefined || (isLost && tx.behind));
};

/** The transactions as they stood at the last head looked at, and the breaks counted by then. */
interface Watched {
  readonly txs: ReadonlyArray<Followed>;
  readonly breaks: number;
}

/** One head of a wait that began at `began`: a look at each transaction, and all once it is over. */
const atHead = Effect.fnUntraced(function* (
  began: number,
  deep: Depth,
  { txs, breaks }: Watched,
  { head, breaks: now }: Tick,
) {
  const waited = (yield* Clock.currentTimeMillis) - began;
  const look = { head, moved: now !== breaks, waited };
  const next = yield* Effect.forEach(txs, (tx) => advance(tx, look, deep), {
    concurrency: "unbounded",
  });
  return [{ txs: next, breaks: now }, isOver(next) ? [next] : []] as const;
});

/** With no new head for that long, a wait looks once more. Longer than the slots of Ethereum. */
const QUIET = "15 seconds";

/** What is left after the first answers: watched, with one look per head, until all is over. */
const watched = (
  transactions: ReadonlyArray<Followed>,
  confirmations: Confirmations,
): Effect.Effect<Ended, Error, Transport> => {
  const deep = deepEnough(confirmations);
  const over = Effect.flatMap(Clock.currentTimeMillis, (began) =>
    ticks(QUIET).pipe(
      Stream.mapAccumEffect(
        (): Watched => ({ txs: transactions, breaks: 0 }),
        (before, tick) => atHead(began, deep, before, tick),
      ),
      first,
    ),
  );
  // While it waits, its transactions count among those the transport's waits ask receipts for.
  return Effect.acquireUseRelease(
    Effect.map(shared, (state) => {
      state.followed += transactions.length;
      return state;
    }),
    () => Effect.map(over, ended),
    (state) =>
      Effect.sync(() => {
        state.followed -= transactions.length;
      }),
  );
};

/**
 * The start of a wait: the receipts, asked for together and before any head. What is in no block
 * yet has none, and {@link finish} goes on from there.
 */
export const begin = (
  transactions: ReadonlyArray<Followed>,
): Effect.Effect<ReadonlyArray<Followed>, Error, Transport> =>
  Effect.forEach(
    transactions,
    (tx) =>
      Effect.map(Receipts.of(tx.hash), (receipt): Followed => ({ ...tx, receipt, fresh: true })),
    { concurrency: "unbounded" },
  );

/** Whether each transaction was in a block when it was last asked for. */
export const isMined = (transactions: ReadonlyArray<Followed>): boolean =>
  transactions.every((tx) => tx.receipt !== undefined);

/** The rest of a wait that {@link begin} started: what became of every transaction. */
export const finish: (
  begun: ReadonlyArray<Followed>,
  confirmations: Confirmations,
) => Effect.Effect<Ended, Error, Transport> = Effect.fnUntraced(function* (begun, confirmations) {
  if (begun.length === 0) return { receipts: [] };
  // One is in no block yet: the heads say when. What was read stands at the first of them.
  if (!isMined(begun)) return yield* watched(begun, confirmations);
  const receipts = begun.flatMap((tx) => tx.receipt ?? []);
  const reach = yield* reachOf(confirmations);
  if (receipts.every((receipt) => isDeep(confirmations, receipt, reach))) return { receipts };
  // Not deep enough: the heads say when. The receipts are held as any that was read at an
  // earlier head, and each is asked for once more at the head that makes it deep enough.
  return yield* watched(
    begun.map((tx) => ({ ...tx, fresh: false })),
    confirmations,
  );
});

/**
 * Waits until none of the transactions is on its way, and says what became of them: in a block as
 * deep as asked, dropped, or lost.
 *
 * The receipts are asked for first, together. When all are there and deep enough, that is the
 * whole wait: no block is watched, so a transaction mined long ago costs its one request.
 */
export const follow = (
  transactions: ReadonlyArray<Followed>,
  confirmations: Confirmations,
): Effect.Effect<Ended, Error, Transport> =>
  Effect.flatMap(begin(transactions), (begun) => finish(begun, confirmations));
