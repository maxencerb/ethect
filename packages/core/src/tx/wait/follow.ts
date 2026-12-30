/**
 * Following transactions into blocks, on the node. The receipts are asked for first: a
 * transaction that is in a block, as deep as asked, needs no head. Only what is left is
 * watched, with one look per head of `Block.watch`.
 *
 * ```text
 * first, with no head
 *   the receipts, together               eth_getTransactionReceipt, one per transaction. None for
 *                                        one whose receipt came as `Tx.send` submitted it
 *   all there: how far is the chain?     1 confirmation: nothing to ask.  n: eth_blockNumber.
 *                                        "safe", "finalized": eth_getBlockByNumber(tag)
 *   does that chain have their blocks?   eth_getBlockByNumber(number), one per block. Some nodes give
 *                                        a receipt while its block is being built: it is none yet.
 *                                        1 confirmation: none for one that a signer has just read
 *                                        with its block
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
 *
 * one reverted, was dropped or is lost   what says so is looked at once more: proof.ts
 * in the end                             the signers of this program are told what became of each:
 *                                        what may be signed again is not theirs to send again
 *                                                                     signer/local/counter.ts
 * ```
 */
import { Effect, Stream } from "effect";
import { isReadWithBlock, saidOf } from "../../internal/inChain.ts";
import { AT_ONCE } from "../../internal/atOnce.ts";
import { mined } from "../../internal/limit.ts";
import * as Lookout from "../../internal/lookout.ts";
import * as Now from "../../internal/now.ts";
import { handed } from "../../internal/synced.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { TxDropped, TxLost } from "../errors.ts";
import { type Confirmations, deepEnough, type Depth, isDeep, reachOf } from "./depth.ts";
import type { Sent } from "./known.ts";
import { inBlocks, proven } from "./proof.ts";
import { shared } from "./shared.ts";
import { advance, type Followed } from "./standing.ts";
import { first, type Tick, ticks } from "./ticks.ts";

export type { Followed } from "./standing.ts";

/** What became of transactions, once none of them is on its way. */
export interface Ended {
  /** The receipt of each, in their order. None for one that is lost or dropped. */
  readonly receipts: ReadonlyArray<Receipt.Receipt | undefined>;
  /** Who sent each and at which nonce, as far as it was asked. A receipt says it too. */
  readonly sent?: ReadonlyArray<Sent | undefined>;
  /** The first one nobody can say anything of. */
  readonly lost?: TxLost | undefined;
  /** The first one whose nonce another call took. */
  readonly dropped?: TxDropped | undefined;
}

const receiptOf = ({ receipt, instead }: Followed) => (instead === undefined ? receipt : undefined);

/** Says to a time limit what is in a block, whether or not it is as deep as asked. */
const shown = (txs: ReadonlyArray<Followed>) =>
  mined(() => txs.flatMap((tx) => receiptOf(tx) ?? []));

/** What a wait ends with. `nonces` are those of the transactions a signer of this program sent. */
const ended = (txs: ReadonlyArray<Followed>, nonces: ReadonlyArray<number | undefined>): Ended => {
  const places = txs.map(receiptOf);
  const receipts = places.flatMap((receipt) => receipt ?? []);
  const at = txs.findIndex((tx) => tx.lost !== undefined);
  const lost = txs[at]?.lost;
  // a nonce that is taken is of no use to send it again
  const nonce = lost?.reason._tag === "UnknownTransaction" ? nonces[at] : undefined;
  const again = nonce !== undefined && { reason: { _tag: "UnknownTransaction", nonce } as const };
  const dropped = txs.find((tx) => tx.instead !== undefined)?.instead?.dropped;
  return {
    receipts: places,
    sent: txs.map((tx) => tx.sent),
    lost: lost && new TxLost({ ...lost, ...again, receipts }),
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

/**
 * What a signer is told of a transaction. One that reverted is over as one that was dropped is:
 * whoever waits may sign it again. One that waits behind a lost one is lost too: its signer lets go
 * of both. Only the first is to be sent again, at its nonce: the node may still have the others.
 */
const became = ({ receipt, settled, instead, lost }: Followed): Lookout.Over["became"] => {
  if (instead !== undefined || lost?.reason._tag === "NonceTaken") return "outrun";
  if (receipt?.status === "reverted") return "outrun";
  return settled ? "mined" : "lost";
};

/**
 * Tells its signer what became of a transaction, which gives its nonce. What the signer keeps is
 * the last one it sent there: of one that is lost, all that it sent in its place are too.
 */
const tell = (tx: Followed) => {
  const { hash, sent } = tx.instead?.of ?? tx;
  const reason = tx.lost?.reason;
  const by =
    tx.instead?.dropped.replacedBy ??
    (reason?._tag === "NonceTaken" ? reason.replacedBy : undefined);
  const over = { nonce: sent?.nonce, became: became(tx), by };
  const hashes = over.became === "lost" ? [hash, ...(sent?.others ?? [])] : [hash];
  return Effect.map(
    Effect.forEach(hashes, (hash) => Lookout.tell({ ...over, hash }, sent?.from)),
    (nonces) => nonces.find((nonce) => nonce !== undefined),
  );
};

/** The transactions as they stood at the last head looked at, and the breaks counted by then. */
interface Watched {
  readonly txs: ReadonlyArray<Followed>;
  readonly breaks: number;
}

/**
 * One head of a wait that began at `began`: a look at each transaction, and all once it is over.
 */
const atHead = Effect.fnUntraced(function* (
  began: number,
  deep: Depth,
  { txs, breaks }: Watched,
  { head, breaks: now }: Tick,
) {
  const waited = (yield* Now.now) - began;
  const look = { head, moved: now !== breaks, waited };
  const next = yield* Effect.forEach(txs, (tx) => advance(tx, look, deep), AT_ONCE);
  yield* shown(next);
  if (!isOver(next)) return [{ txs: next, breaks: now }, []] as const;
  const over = yield* proven(next, waited);
  return [{ txs: over, breaks: now }, over === next ? [next] : []] as const;
});

/** With no new head for that long, a wait looks once more. Longer than the slots of Ethereum. */
const QUIET = "15 seconds";

/** What is left after the first answers: watched, with one look per head, until all is over. */
const watched = (
  transactions: ReadonlyArray<Followed>,
  confirmations: Confirmations,
): Effect.Effect<ReadonlyArray<Followed>, Error, Transport> => {
  const deep = deepEnough(confirmations);
  const over = Effect.flatMap(Now.now, (began) =>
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
    () => over,
    (state) =>
      Effect.sync(() => {
        state.followed -= transactions.length;
      }),
  );
};

/** The transactions, once none is on its way. */
const followed = Effect.fnUntraced(function* (
  transactions: ReadonlyArray<Followed>,
  confirmations: Confirmations = 1,
): Effect.fn.Return<ReadonlyArray<Followed>, Error, Transport> {
  const asked = yield* Effect.forEach(
    transactions,
    (tx) =>
      handed(tx.hash).pipe(
        Effect.flatMap((receipt) => (receipt ? Effect.succeed(receipt) : saidOf(tx.hash))),
        Effect.map((receipt): Followed => ({ ...tx, receipt, fresh: true })),
      ),
    // one alone needs no fiber of its own
    transactions.length === 1 ? undefined : AT_ONCE,
  );
  const isThere = asked.every((tx) => tx.receipt !== undefined);
  const isCounted = confirmations !== 1;
  // Before the blocks: when a reorg takes one out in between, the chain that is that far does not have
  // it.
  const reach = isThere ? yield* reachOf(confirmations) : undefined;
  const placed = inBlocks(asked, 0, isCounted ? undefined : isReadWithBlock);
  const txs = yield* Effect.tap(placed, shown);
  const receipts = txs.flatMap((tx) => tx.receipt ?? []);
  if (
    receipts.length === txs.length &&
    receipts.every((receipt) => isDeep(confirmations, receipt, reach))
  ) {
    return txs.map((tx) => ({ ...tx, settled: true }));
  }
  // One is in no block yet, or not deep enough: the heads say when. What was read stands at the first
  // of them, but for a receipt that blocks are counted on. That one is held as any that was read at an
  // earlier head, and is asked for once more at the head that makes it deep enough.
  return yield* watched(
    txs.map((tx) => (isCounted && tx.receipt !== undefined ? { ...tx, fresh: false } : tx)),
    confirmations,
  );
});

/**
 * Waits until none of the transactions is on its way, and says what became of them: in a block as
 * deep as asked, dropped, or lost.
 *
 * The receipts are asked for first, together. When all are there and deep enough, that is the
 * whole wait: no block is watched, so a transaction mined long ago costs two requests, its receipt and
 * the block of it.
 */
export const follow = (
  transactions: ReadonlyArray<Followed>,
  confirmations: Confirmations,
): Effect.Effect<Ended, Error, Transport> =>
  transactions.length === 0
    ? Effect.succeed({ receipts: [] })
    : followed(transactions, confirmations).pipe(
        Effect.flatMap((txs) => Effect.map(Effect.forEach(txs, tell), (at) => ended(txs, at))),
      );
