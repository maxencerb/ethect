/**
 * Following transactions into blocks, on the node. One look per head of `Block.watch`.
 *
 * ```text
 * no receipt yet
 *   its receipt                          eth_getTransactionReceipt, or the receipts of the head
 *   none, and nobody said who sent it    eth_getTransactionByHash: its sender, its nonce
 *     unknown to the node at 3 heads in a row, two minutes into the wait   → TxDropped
 *   none, and its nonce is taken         eth_getTransactionCount(sender, "latest")
 *     2 heads in a row: what took it, in the blocks since the nonce was last seen free
 *       itself                           it is in a block: its receipt is asked for again
 *       the same call, other fees        the wallet sped it up: the new hash is followed
 *       anything else, or nothing        → TxDropped { transaction, replacedBy }
 *
 * a receipt
 *   deep enough?     a number n: head - block + 1 >= n.  "safe", "finalized": that block reached it
 *   when it is       asked for once more. Gone, or in another block: a reorg. The wait goes on
 *   a head that does not follow the one before it: every receipt is asked for again
 *
 * all settled        → the receipts, in the order of the hashes
 * ```
 */
import { Clock, Effect, Stream } from "effect";
import type * as Block from "../../chain/Block.ts";
import { ask } from "../../internal/ask.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { getBlockByNumber } from "../../rpc/namespaces/eth/blocks.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { TxDropped } from "../errors.ts";
import type { WaitOptions } from "../Tx.ts";
import * as Receipts from "./receipts.ts";
import { type Sent, sentBy, sentOf, takerOf } from "./replaced.ts";
import { once, shared } from "./shared.ts";
import { first, ticks } from "./ticks.ts";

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
  /** The block what took its nonce is looked for from: the last one its nonce was seen free at. */
  readonly since: bigint | undefined;
}

/** A transaction to follow, of which nothing was read yet. */
export const followed = (hash: Hash.Hash, sent?: Sent): Followed => ({
  hash,
  sent,
  receipt: undefined,
  settled: false,
  absentAt: undefined,
  strikes: 0,
  since: undefined,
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

type Depth = (
  receipt: Receipt.Receipt,
  head: Block.Head,
) => Effect.Effect<boolean, Error, Transport>;

/**
 * Whether a receipt is as deep as asked. A number counts blocks, the one of the receipt
 * included: one is any block at all. A tag asks the node where that block is, once per head.
 */
const deepEnough =
  (confirmations: WaitOptions["confirmations"] = 1): Depth =>
  (receipt, head) =>
    typeof confirmations === "number"
      ? Effect.succeed(
          !(confirmations > 1) || Number(head.number - receipt.blockNumber) + 1 >= confirmations,
        )
      : Effect.map(
          once(head, `block:${confirmations}`, ask(getBlockByNumber(confirmations, false))),
          (block) => block !== null && block.number !== null && block.number >= receipt.blockNumber,
        );

const dropped = (transaction: Hash.Hash, { mined }: Look, replacedBy?: Hash.Hash) =>
  Effect.fail(
    new TxDropped({
      transaction,
      receipts: mined,
      ...(replacedBy !== undefined && { replacedBy }),
    }),
  );

/** One look at a transaction: where it stands at this head. */
const advance = (
  tx: Followed,
  look: Look,
  deep: Depth,
): Effect.Effect<Followed, TxDropped | Error, Transport> =>
  Effect.gen(function* () {
    // A chain that moved takes back what was read from it, a settled receipt included.
    if (tx.settled && !look.moved) return tx;
    const held = look.moved ? undefined : tx.receipt;
    const receipt = held ?? (yield* Receipts.at(tx.hash, look.head, tx.absentAt));
    if (receipt === undefined) return yield* missing(tx, look, deep);
    const mined = { ...tx, receipt, settled: false, absentAt: undefined, strikes: 0 };
    if (!(yield* deep(receipt, look.head))) return mined;
    // Deep enough. A receipt read at an earlier head is asked for once more: a reorg may have taken it.
    const still = held === undefined ? receipt : yield* Receipts.of(tx.hash);
    return { ...mined, receipt: still, settled: still?.blockHash === receipt.blockHash };
  });

/** A transaction that is in no block at this head: on its way, replaced, or gone. */
const missing = (
  tx: Followed,
  look: Look,
  deep: Depth,
): Effect.Effect<Followed, TxDropped | Error, Transport> =>
  Effect.gen(function* () {
    const { head } = look;
    const absent = { ...tx, receipt: undefined, settled: false, absentAt: head.hash };
    const sent = tx.sent ?? (yield* sentOf(tx.hash));
    if (sent === undefined) {
      // The node has neither the transaction nor its receipt. It may not have heard of it yet.
      const strikes = tx.strikes + 1;
      const given = strikes < UNHEARD || look.waited < UNHEARD_FOR;
      return given ? { ...absent, strikes } : yield* dropped(tx.hash, look);
    }
    const count = yield* once(
      head,
      `count:${sent.from}`,
      ask(getTransactionCount(sent.from, "latest")),
    );
    if (count <= sent.nonce) return { ...absent, sent, strikes: 0, since: head.number };
    // Its nonce is taken and it has no receipt. At one head, that may be a node that has the
    // block and not the receipt yet. At two, another transaction took the nonce.
    const since = tx.since ?? head.number;
    const strikes = tx.sent === undefined ? 1 : tx.strikes + 1;
    if (strikes < TAKEN) return { ...absent, sent, strikes, since };
    const taker = yield* takerOf(sent, since, head);
    if (taker === undefined) return yield* dropped(tx.hash, look);
    // Itself: it is in a block after all, and its receipt is asked for again by its hash.
    if (taker.hash === tx.hash) return { ...absent, sent, absentAt: undefined, strikes: 0, since };
    const other = sentBy(taker);
    if (other.carries !== sent.carries) return yield* dropped(tx.hash, look, taker.hash);
    // The same call with other fees: the wallet sped it up, and it is in a block already.
    return yield* advance(followed(taker.hash, other), look, deep);
  });

/**
 * Waits for every transaction to be in a block, as deep as asked, and gives their receipts in
 * order: of those that succeeded and of those that reverted.
 */
export const follow = (
  transactions: ReadonlyArray<Followed>,
  confirmations: WaitOptions["confirmations"],
): Effect.Effect<ReadonlyArray<Receipt.Receipt>, TxDropped | Error, Transport> => {
  if (transactions.length === 0) return Effect.succeed([]);
  const deep = deepEnough(confirmations);
  const settled = Effect.flatMap(Clock.currentTimeMillis, (began) =>
    ticks.pipe(
      Stream.mapAccumEffect(
        () => ({ txs: transactions, breaks: 0 }),
        ({ txs, breaks }, { head, breaks: now }) =>
          Effect.gen(function* () {
            const mined = txs.flatMap((tx) => tx.receipt ?? []);
            const waited = (yield* Clock.currentTimeMillis) - began;
            const look = { head, moved: now !== breaks, mined, waited };
            const next = yield* Effect.forEach(txs, (tx) => advance(tx, look, deep), {
              concurrency: "unbounded",
            });
            const done = next.every((tx) => tx.settled) ? [next] : [];
            return [{ txs: next, breaks: now }, done] as const;
          }),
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
