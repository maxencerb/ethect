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
 * then, at each head, for what is left
 *   one was in no block                  at the first head, what was read a moment ago stands: no
 *                                        receipt is asked for again, unless the node says there
 *                                        that the transaction is in a block, or its nonce taken
 *   no receipt yet
 *     its receipt                        eth_getTransactionReceipt, or the receipts of the head
 *     none, and nobody said who sent it  eth_getTransactionByHash: its sender, its nonce
 *       unknown to the node at 3 heads in a row, and for 2 minutes     → TxDropped
 *       known, and it does not say its nonce or what it carries: only its receipt settles it
 *     none, and its nonce is taken       eth_getTransactionCount(sender, "latest")
 *       2 heads in a row: what took it, in the blocks since the nonce was last seen free
 *         a type whose nonce is another  when the signer said it: only its receipt settles it
 *         itself                         it is in a block: its receipt is asked for again
 *         the same call, other fees      the wallet sped it up: the new hash is followed
 *         anything else, or nothing      → TxDropped { transaction, replacedBy }
 *   a receipt
 *     deep enough?   a number n: head - block + 1 >= n.  "safe", "finalized": that block reached it
 *     when it is     asked for once more. Gone, or in another block: a reorg. The wait goes on
 *     a head that does not follow the one before it: every receipt is asked for again
 *
 * all settled        → the receipts, in the order of the hashes
 * ```
 */
import { Clock, Effect, Stream } from "effect";
import type * as Block from "../../chain/Block.ts";
import { ask } from "../../internal/ask.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { getBlockByNumber } from "../../rpc/namespaces/eth/blocks.ts";
import { blockNumber } from "../../rpc/namespaces/eth/client.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { TxDropped } from "../errors.ts";
import type { WaitOptions } from "../Tx.ts";
import * as Receipts from "./receipts.ts";
import { type Known, knownOf, type Sent, sentBy, takerOf } from "./replaced.ts";
import { once, shared } from "./shared.ts";
import { first, type Tick, ticks } from "./ticks.ts";

/** A transaction that is followed, as it stood at the last head looked at. */
export interface Followed {
  readonly hash: Hash.Hash;
  /** Who sent it and at which nonce: said by whoever waits, or asked of the node. */
  readonly sent: Sent | undefined;
  /** Its receipt, while it is in a block. */
  readonly receipt: Receipt.Receipt | undefined;
  /** In a block as deep as asked, and still there when asked once more. */
  readonly settled: boolean;
  /** The head at which it was last found in no block. */
  readonly absentAt: Hash.Hash | undefined;
  /** Heads in a row at which it looked gone: unknown to the node, or its nonce taken. */
  readonly strikes: number;
  /** How long the wait had gone on when the node last knew it, or its receipt, in milliseconds. */
  readonly heard: number;
  /** The block what took its nonce is looked for from: the last one its nonce was seen free at. */
  readonly since: bigint | undefined;
  /**
   * Whether it was asked for a moment ago, before any head: its receipt is there, or was not.
   * The first head does not ask for it again, unless what is read there says the chain moved on.
   */
  readonly fresh: boolean;
}

/** A transaction to follow, of which nothing was read yet. */
export const followed = (hash: Hash.Hash, sent?: Sent): Followed => ({
  hash,
  sent,
  receipt: undefined,
  settled: false,
  absentAt: undefined,
  strikes: 0,
  heard: 0,
  since: undefined,
  fresh: false,
});

/** One look at the chain: its head, and what the wait knows as it looks. */
interface Look {
  readonly head: Block.Head;
  /** Whether a head given since the last look did not follow the one before it. */
  readonly moved: boolean;
  /** The receipts held before this look: what a transaction that is dropped leaves behind. */
  readonly mined: ReadonlyArray<Receipt.Receipt>;
  /** How long the wait has gone on, in milliseconds. */
  readonly waited: number;
}

/** Heads in a row at which the node knows nothing of a hash before it is given up. */
const UNHEARD = 3;

/**
 * How long a hash the node knows nothing of is waited for, in milliseconds, whatever the
 * heads. A wallet sends through a node of its own: on a chain whose blocks come four a second,
 * three heads are gone before this node has heard of the transaction. Two minutes.
 */
const UNHEARD_FOR = 120_000;

/** Heads in a row at which a nonce is taken, with no receipt, before what took it is looked for. */
const TAKEN = 2;

type Confirmations = WaitOptions["confirmations"];

/**
 * How far the chain is, for the depth asked: the number of its latest block, or of the block
 * of the tag. Nothing when one block is deep enough, which a receipt says by being there.
 *
 * With a head, the head says it, and the block of a tag is asked for once per head by every
 * wait of the transport. With none, it is one request: `eth_blockNumber`, or the block of the tag.
 */
const reachOf = (
  confirmations: Confirmations = 1,
  head?: Block.Head,
): Effect.Effect<bigint | undefined, Error, Transport> => {
  if (typeof confirmations === "number") {
    if (!(confirmations > 1)) return Effect.succeed(undefined);
    return head === undefined ? ask(blockNumber()) : Effect.succeed(head.number);
  }
  const tagged = ask(getBlockByNumber(confirmations, false));
  return Effect.map(
    head === undefined ? tagged : once(head, `block:${confirmations}`, tagged),
    (block) => block?.number ?? undefined,
  );
};

/**
 * Whether a receipt is as deep as asked, the chain being as far as `reach`. A number counts
 * blocks, the one of the receipt included: one is any block at all. A tag is deep enough once
 * its block is the receipt's, or past it.
 */
const isDeep = (
  confirmations: Confirmations = 1,
  receipt: Receipt.Receipt,
  reach: bigint | undefined,
): boolean => {
  if (typeof confirmations !== "number") return reach !== undefined && reach >= receipt.blockNumber;
  if (!(confirmations > 1)) return true;
  return reach !== undefined && Number(reach - receipt.blockNumber) + 1 >= confirmations;
};

type Depth = (
  receipt: Receipt.Receipt,
  head: Block.Head,
) => Effect.Effect<boolean, Error, Transport>;

/** Whether a receipt is as deep as asked, at a head. */
const deepEnough =
  (confirmations: Confirmations): Depth =>
  (receipt, head) =>
    Effect.map(reachOf(confirmations, head), (reach) => isDeep(confirmations, receipt, reach));

const dropped = (transaction: Hash.Hash, { mined }: Look, replacedBy?: Hash.Hash) =>
  Effect.fail(
    new TxDropped({
      transaction,
      receipts: mined,
      ...(replacedBy !== undefined && { replacedBy }),
    }),
  );

/** One look at a transaction: where it stands at this head. */
const advance = Effect.fnUntraced(function* (
  tx: Followed,
  look: Look,
  deep: Depth,
): Effect.fn.Return<Followed, TxDropped | Error, Transport> {
  // A chain that moved takes back what was read from it, a settled receipt included.
  if (tx.settled && !look.moved) return { ...tx, heard: look.waited };
  // What was read a moment ago, before the heads, stands at the first of them.
  const fresh = tx.fresh && !look.moved;
  const held = look.moved ? undefined : tx.receipt;
  const receipt = held ?? (fresh ? undefined : yield* Receipts.at(tx.hash, look.head, tx.absentAt));
  if (receipt === undefined) return yield* missing({ ...tx, fresh }, look, deep);
  const mined = {
    ...tx,
    receipt,
    settled: false,
    absentAt: undefined,
    strikes: 0,
    heard: look.waited,
    fresh: false,
  };
  if (!(yield* deep(receipt, look.head))) return mined;
  // Deep enough. A receipt read at an earlier head is asked for once more: a reorg may have taken it.
  const still = held === undefined || fresh ? receipt : yield* Receipts.of(tx.hash);
  return { ...mined, receipt: still, settled: still?.blockHash === receipt.blockHash };
});

/**
 * A transaction that is in no block at this head: on its way, replaced, or gone.
 *
 * One whose receipt was asked for a moment ago, before the heads, was not asked for at this
 * head. A block may have come in between: when the node says the transaction is in one, or
 * that its nonce is taken, its receipt is asked for at once.
 */
const missing = Effect.fnUntraced(function* (
  tx: Followed,
  look: Look,
  deep: Depth,
): Effect.fn.Return<Followed, TxDropped | Error, Transport> {
  const { head } = look;
  const absent = { ...tx, receipt: undefined, settled: false, absentAt: head.hash, fresh: false };
  const again = (sent: Sent | undefined) => advance({ ...tx, sent, fresh: false }, look, deep);
  // It names no nonce another could take. It is waited for as long as the node has it.
  const byReceipt = ({ mined }: Known): Followed => ({
    ...absent,
    sent: undefined,
    // in a block, and no receipt yet: the next block is not the one to look in
    absentAt: mined ? undefined : head.hash,
    strikes: 0,
    heard: look.waited,
  });
  const known = tx.sent === undefined ? yield* knownOf(tx.hash) : undefined;
  const sent = tx.sent ?? known?.sent;
  if (known !== undefined && sent === undefined) {
    return tx.fresh && known.mined ? yield* again(undefined) : byReceipt(known);
  }
  if (sent === undefined) {
    // The node has neither the transaction nor its receipt. It may not have heard of it yet.
    const strikes = tx.strikes + 1;
    const given = strikes < UNHEARD || look.waited - tx.heard < UNHEARD_FOR;
    // its receipt was not asked for at this head: nothing says this block does not hold it
    const absentAt = tx.fresh ? undefined : head.hash;
    return given ? { ...absent, absentAt, strikes } : yield* dropped(tx.hash, look);
  }
  if (tx.fresh && known?.mined) return yield* again(sent);
  const count = yield* once(
    head,
    `count:${sent.from}`,
    ask(getTransactionCount(sent.from, "latest")),
  );
  if (count <= sent.nonce) return { ...absent, sent, strikes: 0, since: head.number };
  if (tx.fresh) return yield* again(sent);
  // Its nonce is taken and it has no receipt. At one head, that may be a node that has the
  // block and not the receipt yet. At two, another transaction took the nonce.
  const since = tx.since ?? head.number;
  const strikes = tx.sent === undefined ? 1 : tx.strikes + 1;
  if (strikes < TAKEN) return { ...absent, sent, strikes, since };
  if (sent.carries === undefined) {
    // Its signer said the nonce, and not the node, which may count that one apart.
    const told = yield* knownOf(tx.hash);
    if (told !== undefined && told.sent === undefined) return byReceipt(told);
  }
  const taker = yield* takerOf(tx.hash, sent, since, head);
  if (taker === undefined) return yield* dropped(tx.hash, look);
  // Itself: it is in a block after all, and its receipt is asked for again by its hash.
  if (taker.hash === tx.hash) return { ...absent, sent, absentAt: undefined, strikes: 0, since };
  const other = sentBy(taker);
  if (other === undefined || other.carries !== sent.carries)
    return yield* dropped(tx.hash, look, taker.hash);
  // The same call with other fees: the wallet sped it up, and it is in a block already.
  return yield* advance(followed(taker.hash, other), look, deep);
});

/** The transactions as they stood at the last head looked at, and the breaks counted by then. */
interface Watched {
  readonly txs: ReadonlyArray<Followed>;
  readonly breaks: number;
}

/**
 * One head of a wait that began at `began`: a look at each transaction, and all of them once
 * every one is settled.
 */
const atHead = Effect.fnUntraced(function* (
  began: number,
  deep: Depth,
  { txs, breaks }: Watched,
  { head, breaks: now }: Tick,
) {
  const mined = txs.flatMap((tx) => tx.receipt ?? []);
  const waited = (yield* Clock.currentTimeMillis) - began;
  const look = { head, moved: now !== breaks, mined, waited };
  const next = yield* Effect.forEach(txs, (tx) => advance(tx, look, deep), {
    concurrency: "unbounded",
  });
  const done = next.every((tx) => tx.settled) ? [next] : [];
  return [{ txs: next, breaks: now }, done] as const;
});

/** What is left after the first answers: watched, with one look per head, until all is settled. */
const watched = (
  transactions: ReadonlyArray<Followed>,
  confirmations: Confirmations,
): Effect.Effect<ReadonlyArray<Receipt.Receipt>, TxDropped | Error, Transport> => {
  const deep = deepEnough(confirmations);
  const settled = Effect.flatMap(Clock.currentTimeMillis, (began) =>
    ticks.pipe(
      Stream.mapAccumEffect(
        (): Watched => ({ txs: transactions, breaks: 0 }),
        (seen, tick) => atHead(began, deep, seen, tick),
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
    () => Effect.map(settled, (txs) => txs.flatMap((tx) => tx.receipt ?? [])),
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

/** The rest of a wait that {@link begin} started, up to the receipts of every transaction. */
export const finish: (
  begun: ReadonlyArray<Followed>,
  confirmations: Confirmations,
) => Effect.Effect<ReadonlyArray<Receipt.Receipt>, TxDropped | Error, Transport> =
  Effect.fnUntraced(function* (begun, confirmations) {
    if (begun.length === 0) return [];
    // One is in no block yet: the heads say when. What was read stands at the first of them.
    if (!isMined(begun)) return yield* watched(begun, confirmations);
    const receipts = begun.flatMap((tx) => tx.receipt ?? []);
    const reach = yield* reachOf(confirmations);
    if (receipts.every((receipt) => isDeep(confirmations, receipt, reach))) return receipts;
    // Not deep enough: the heads say when. The receipts are held as any that was read at an
    // earlier head, and each is asked for once more at the head that makes it deep enough.
    return yield* watched(
      begun.map((tx) => ({ ...tx, fresh: false })),
      confirmations,
    );
  });

/**
 * Waits for every transaction to be in a block, as deep as asked, and gives their receipts in
 * order: of those that succeeded and of those that reverted.
 *
 * The receipts are asked for first, together. When all are there and deep enough, that is the
 * whole wait: no block is watched, so a transaction mined long ago costs its one request.
 */
export const follow = (
  transactions: ReadonlyArray<Followed>,
  confirmations: Confirmations,
): Effect.Effect<ReadonlyArray<Receipt.Receipt>, TxDropped | Error, Transport> =>
  Effect.flatMap(begin(transactions), (begun) => finish(begun, confirmations));
