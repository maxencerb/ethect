/**
 * Where one transaction stands at a head, and what is kept of it for the next one.
 *
 * ```text
 * a receipt                              deep enough?                                     depth.ts
 *   when it is                           asked for once more. Gone, or in another block: a reorg.
 *                                        The wait goes on
 *   a head that does not follow the one  every receipt is asked for again, and what was concluded
 *   before it                            is looked at again
 *
 * no receipt                             eth_getTransactionReceipt, or the receipts of the head
 *   nobody said who sent it              eth_getTransactionByHash: its sender, its nonce
 *     unknown to the node                at 3 heads in a row, and for 2 minutes           → lost
 *     known, with no nonce to follow     only its receipt settles it
 *   its nonce is free                    eth_getTransactionCount(sender, "latest")
 *     at 2 heads, or after a reorg       the signer that sent it from this program sends again what
 *                                        the node forgot                 signer/local/look.ts
 *     for 2 minutes                      eth_getTransactionByHash: the node still has it, or
 *                                        forgot it, at 3 heads in a row                   → lost
 *                                        not asked when its signer said the nonce: it may have
 *                                        gone where this node does not see it. The signer sends it
 *                                        again, and the node refuses it: at 3 heads in a row, and
 *                                        for 2 minutes                                    → lost
 *   its nonce is taken
 *     its signer sent others at it       eth_getTransactionByHash of each: the one in a block took it
 *     none, or none of those             at 2 heads in a row, and for 10 seconds: by what?
 *                                                                                    replaced.ts
 *     the same call, other fees          it was sped up: the new hash is followed
 *     another call                       it is followed too. As deep as asked          → dropped
 *     not found, or not known to be      → lost
 *     the same call or another one
 *     itself                             it is in a block: its receipt is asked for at each head.
 *                                        None for a minute → that failure
 *     could not look                     asked again. For a minute → what the node answered
 * ```
 */
import { Effect } from "effect";
import type * as Block from "../../chain/Block.ts";
import type { RpcError } from "../../errors/RpcError.ts";
import { TransportError } from "../../errors/TransportError.ts";
import { ask } from "../../internal/ask.ts";
import { contentOf, empty } from "../../internal/content.ts";
import * as Lookout from "../../internal/lookout.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Error, Transport } from "../../transport/service.ts";
import type { TxDropped, TxLost } from "../errors.ts";
import type { Depth } from "./depth.ts";
import { type Content, type Known, knownOf, type Sent, sentBy } from "./known.ts";
import * as Receipts from "./receipts.ts";
import { takerOf } from "./replaced.ts";
import { once } from "./shared.ts";
import { FORGOTTEN, isSure, seen, type Sign, TAKEN, UNREAD } from "./signs.ts";

/** A failure of the wait without its receipts, which are known once every transaction is judged. */
type Why<Failure extends TxDropped | TxLost> = Pick<
  Failure,
  Extract<keyof Failure, "reason" | "transaction" | "replacedBy" | "cause">
>;

/** A transaction that is followed, as it stood at the last head looked at. */
export interface Followed {
  readonly hash: Hash.Hash;
  /** Who sent it and at which nonce: said by whoever waits, or asked of the node. */
  readonly sent?: Sent | undefined;
  /** Its receipt, while it is in a block. */
  readonly receipt?: Receipt.Receipt | undefined;
  /** In a block as deep as asked, and still there when asked once more. */
  readonly settled?: boolean;
  /** Nobody can say what became of it. It is looked at again while others are waited for. */
  readonly lost?: Why<TxLost> | undefined;
  /** The one followed is another call, which took the nonce of this one. */
  readonly instead?: { readonly of: Followed; readonly dropped: Why<TxDropped> } | undefined;
  /** An earlier nonce of its sender is free: it is mined after another transaction. */
  readonly behind?: boolean | undefined;
  /** The head at which it was last found in no block. */
  readonly absentAt?: Hash.Hash | undefined;
  /** The heads in a row at which the node did not know it. */
  readonly forgotten?: Sign | undefined;
  /** The heads in a row at which its nonce was taken, and it had no receipt. */
  readonly taken?: Sign | undefined;
  /** What would settle it, and could not be read. `inBlock`: its receipt, the node having its block. */
  readonly unread?: { readonly sign: Sign; readonly inBlock: boolean } | undefined;
  /** The looks in a row at which the chain did not have the block of its receipt: `proof.ts`. */
  readonly misplaced?: Sign | undefined;
  /** How long the wait had gone on when the node last knew it, in milliseconds. */
  readonly heard?: number;
  /** The last block its nonce was seen free at. */
  readonly since?: bigint | undefined;
  /**
   * Whether its receipt was asked for a moment ago, before any head. The first head does not ask
   * for it again, unless what is read there says the chain moved on.
   */
  readonly fresh?: boolean;
}

/** One look at the chain: its head, and what the wait knows as it looks. */
export interface Look {
  readonly head: Block.Head;
  /** Whether a head given since the last look did not follow the one before it. */
  readonly moved: boolean;
  /** How long the wait has gone on, in milliseconds. */
  readonly waited: number;
}

type Standing = Effect.fn.Return<Followed, Error, Transport>;

/** Whether two transactions of an account do the same. Not known when one may carry more than it says. */
const compare = (one: Content, other: Content): "same" | "other" | "unknown" => {
  if (!(one.whole && other.whole)) return "unknown";
  return one.hash === other.hash ? "same" : "other";
};

/** Whether a transaction of an account is a cancellation. */
const isCancellation = (content: Content, from: Address.Address) =>
  compare(content, { hash: contentOf(empty(from)), whole: true }) === "same";

/** One look at a transaction: where it stands at this head. */
export const advance = Effect.fnUntraced(function* (
  tx: Followed,
  look: Look,
  deep: Depth,
): Standing {
  const { hash, sent, instead } = tx;
  // A chain that moved takes back what was read from it, a settled receipt included.
  if (tx.settled && !look.moved) return tx;
  // What was read a moment ago, before the heads, stands at the first of them.
  const fresh = tx.fresh === true && !look.moved;
  const held = look.moved ? undefined : tx.receipt;
  const receipt = held ?? (fresh ? undefined : yield* Receipts.at(hash, look.head, tx.absentAt));
  if (receipt === undefined) {
    // What took its nonce is in no block any more: it is followed itself again.
    if (instead !== undefined) return yield* advance(instead.of, look, deep);
    const concluded = look.moved ? { lost: undefined, unread: undefined } : {};
    return yield* missing({ ...tx, ...concluded, fresh }, look, deep);
  }
  const { misplaced } = tx;
  const mined: Followed = { hash, sent, receipt, instead, heard: look.waited, misplaced };
  if (!(yield* deep(receipt, look.head))) return mined;
  // Deep enough. A receipt read at an earlier head is asked for once more: a reorg may have taken it.
  const still = held === undefined || fresh ? receipt : yield* Receipts.of(hash);
  return { ...mined, receipt: still, settled: still?.blockHash === receipt.blockHash };
});

/**
 * A transaction that is in no block at this head: on its way, replaced, or gone.
 *
 * One whose receipt was asked for a moment ago, before the heads, was not asked for at this
 * head. A block may have come in between: when the node says the transaction is in one, or
 * that its nonce is taken, its receipt is asked for at once.
 */
const missing = Effect.fnUntraced(function* (tx: Followed, look: Look, deep: Depth): Standing {
  const { head, waited } = look;
  const { hash } = tx;
  const known = tx.sent === undefined ? yield* knownOf(hash) : undefined;
  const sent = tx.sent ?? known?.sent;
  const again = advance({ ...tx, sent, fresh: false }, look, deep);
  if (tx.fresh && known?.block !== undefined) return yield* again;
  if (known !== undefined && sent === undefined) return yield* byReceipt(tx, known, look);
  // Its receipt was not asked for at this head: nothing says this block does not hold it.
  if (sent === undefined)
    return unheard({ ...tx, absentAt: tx.fresh ? undefined : head.hash }, look);
  const latest = ask(getTransactionCount(sent.from, "latest"));
  // No head came since the last look: what was answered then is not asked of the others, but anew.
  const count = yield* tx.absentAt === head.hash
    ? latest
    : once(head, `count:${sent.from}`, latest);
  if (count > sent.nonce) {
    return yield* tx.fresh ? again : outrun({ ...tx, sent }, look, deep);
  }
  const heard = known === undefined ? (tx.heard ?? 0) : waited;
  const behind = count < sent.nonce;
  const free: Followed = { hash, sent, absentAt: head.hash, since: head.number, heard, behind };
  // Two heads with no block for it, or a reorg: the node may have forgotten it, or one below it.
  // The signer that sent it from this program looks, and sends again what is gone.
  if (tx.since !== undefined || look.moved) {
    yield* once(head, `lookout:${sent.from}`, Lookout.look(sent.from));
  }
  // The node had it, and may have forgotten it since. It is asked now and then, or this wait
  // would have no end.
  if (sent.signed) return yield* bySigner({ ...free, forgotten: tx.forgotten }, sent, look);
  if (waited - heard < FORGOTTEN.lasting) return free;
  if ((yield* knownOf(hash)) !== undefined) return { ...free, heard: waited };
  return unheard({ ...free, forgotten: tx.forgotten }, look);
});

/**
 * Its signer said its nonce: it may have gone where this node does not see it, and the silence of
 * the node says nothing. The signer may know more: the node refused it when it was sent again.
 */
const bySigner = Effect.fnUntraced(function* (
  { forgotten: before, ...tx }: Followed,
  { from, others = [] }: Sent,
  { waited }: Look,
): Standing {
  // What the signer sends again is the last one it sent there: this one, or one in its place.
  let cause: RpcError | undefined;
  for (const hash of [tx.hash, ...others]) cause ??= yield* Lookout.refusal(from, hash);
  if (cause === undefined) return tx;
  const forgotten = seen(before, waited);
  const lost = { reason: "unknownTransaction", transaction: tx.hash, cause } as const;
  return { ...tx, forgotten, lost: isSure(forgotten, waited, FORGOTTEN) ? lost : undefined };
});

/** The node has neither the transaction nor its receipt. It may not have heard of it yet. */
const unheard = (tx: Followed, { waited }: Look): Followed => {
  const { hash, sent, absentAt, since, behind, heard = 0 } = tx;
  const forgotten = seen(tx.forgotten, waited);
  return {
    hash,
    sent,
    absentAt,
    since,
    behind,
    heard,
    forgotten,
    lost: isSure(forgotten, waited, FORGOTTEN)
      ? { reason: "unknownTransaction", transaction: hash }
      : undefined,
  };
};

/** It names no nonce another could take. It is waited for as long as the node has it. */
const byReceipt = Effect.fnUntraced(function* (
  tx: Followed,
  { block }: Known,
  look: Look,
): Standing {
  const { hash } = tx;
  const { head, waited } = look;
  if (block === undefined) return { hash, absentAt: head.hash, heard: waited };
  return yield* withoutReceipt({ ...tx, sent: undefined }, block, look);
});

const noReceipt = (hash: Hash.Hash, block: bigint) =>
  new TransportError({
    reason: { _tag: "MalformedResponse", body: null },
    message: `The node says that the transaction ${hash} is in block ${block}, and has no receipt of it. It may no longer have the receipts of that block: ask another node`,
  });

/** The node says it is in a block, and gives no receipt of it. The next block is not where to look. */
const withoutReceipt = (tx: Followed, block: bigint, look: Look) =>
  unread(tx, look, { inBlock: true, error: noReceipt(tx.hash, block) });

/** What would settle it could not be read. It is asked for again, for a minute. */
const unread = (
  { hash, sent, since, unread: before }: Followed,
  { head, waited }: Look,
  { inBlock, error }: { readonly inBlock: boolean; readonly error: Error },
): Effect.Effect<Followed, Error> => {
  const sign = seen(before?.sign, waited);
  if (isSure(sign, waited, UNREAD)) return Effect.fail(error);
  const absentAt = inBlock ? undefined : head.hash;
  return Effect.succeed({ hash, sent, since, absentAt, heard: waited, unread: { sign, inBlock } });
};

/**
 * Its nonce is taken, and it has no receipt. At one head, that may be a node that has the block
 * and not the receipt yet. When it lasts, another transaction took the nonce.
 */
const outrun = Effect.fnUntraced(function* (
  tx: Followed & { readonly sent: Sent },
  look: Look,
  deep: Depth,
): Standing {
  const { hash, sent, since } = tx;
  const { head, waited } = look;
  const taken = seen(tx.taken, waited);
  const absent: Followed = { hash, sent, since, absentAt: head.hash, heard: waited, taken };
  const lost = (why: Omit<Why<TxLost>, "reason" | "transaction">): Followed => ({
    ...absent,
    lost: { reason: "nonceTaken", transaction: hash, ...why },
  });
  const passed = { ...absent, sent, unread: tx.unread };
  // One that its signer sent at the same nonce: its hash says where it is, and nothing is searched.
  for (const other of sent.others ?? []) {
    const known = yield* knownOf(other);
    if (known?.block === undefined) continue;
    return yield* takenBy(
      passed,
      { hash: other, block: known.block, sent: known.sent },
      look,
      deep,
    );
  }
  // What took it was looked for, and says nothing sure: only its receipt says more.
  if (tx.lost?.reason === "nonceTaken") return { ...absent, lost: tx.lost };
  const isTaken = isSure(taken, waited, TAKEN);
  const told = isTaken || tx.unread?.inBlock ? yield* knownOf(hash) : undefined;
  if (told?.block !== undefined) return yield* withoutReceipt(tx, told.block, look);
  if (!isTaken) return { ...absent, unread: tx.unread };
  // Its signer may have said a nonce that the node does not count this way.
  if (told !== undefined && told.sent === undefined) return yield* byReceipt(tx, told, look);
  const found = yield* Effect.result(takerOf(hash, sent, since, head));
  if (found._tag === "Failure") {
    return yield* unread(tx, look, { inBlock: false, error: found.failure });
  }
  const taker = found.success;
  if ("refused" in taker) return lost({ cause: taker.refused });
  const { transaction } = taker;
  if (transaction === undefined) return lost({});
  const block = transaction.blockNumber ?? head.number;
  if (transaction.hash === hash) return yield* withoutReceipt(tx, block, look);
  const content = sent.content ?? told?.sent?.content;
  const by = { hash: transaction.hash, block, sent: sentBy(transaction) };
  return yield* takenBy({ ...passed, sent: { ...sent, content } }, by, look, deep);
});

/** What took the nonce of a transaction, in a block. */
interface By {
  readonly hash: Hash.Hash;
  readonly block: bigint;
  readonly sent: Known["sent"];
}

/** Another transaction took its nonce: the same call with other fees, a cancellation, or another call. */
const takenBy = Effect.fnUntraced(function* (
  tx: Followed & { readonly sent: Sent },
  by: By,
  look: Look,
  deep: Depth,
): Standing {
  const { hash, sent, since } = tx;
  const is = sent.content && by.sent ? compare(sent.content, by.sent.content) : "unknown";
  // It may be the same call or not: nothing says what one of the two carries.
  if (by.sent === undefined || is === "unknown") {
    const lost = { reason: "nonceTaken", transaction: hash, replacedBy: by.hash } as const;
    return { ...tx, unread: undefined, lost };
  }
  // The same call with other fees: it was sped up, and it is in a block already.
  if (is === "same") {
    const isOurs = sent.others?.includes(by.hash) === true;
    const others = [hash, ...(sent.others ?? [])].filter((other) => other !== by.hash);
    const followed = { ...by.sent, others, ...(isOurs && { signed: true }) };
    return yield* advance({ hash: by.hash, sent: followed }, look, deep);
  }
  const dropped = {
    reason: isCancellation(by.sent.content, sent.from) ? "cancelled" : "replaced",
    transaction: hash,
    replacedBy: by.hash,
  } as const;
  const instead = { of: { hash, sent, since, heard: look.waited }, dropped };
  const followed = yield* advance({ hash: by.hash, sent: by.sent, instead }, look, deep);
  if (followed.instead !== undefined) return followed;
  return yield* unread(tx, look, { inBlock: false, error: noReceipt(by.hash, by.block) });
});
