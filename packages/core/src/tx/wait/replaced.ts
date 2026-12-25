/**
 * What took the nonce of a transaction, once the count of its sender is past it.
 *
 * ```text
 * was it taken long ago?                  at a head of this minute: the 10th block below it, or the one
 *                                         of two minutes before it. eth_getBlockByNumber, then
 *                                         eth_getTransactionCount(sender, block)
 *
 * eth_getTransactionBySenderAndNonce      the transaction itself, from a node that has the method: the
 *                                         search below is for one that has not, or finds none
 *
 * eth_getTransactionCount(sender, block)  7 blocks behind the head, then 31, 127, 511, …: until a
 *                                         block at which the nonce was free. Then half way between
 *                                         the two, until they are neighbours
 * eth_getBlockByNumber(block, true)       the block that took it: the transaction of that sender
 *                                         with that nonce
 * ```
 */
import { Clock, Effect } from "effect";
import type * as Block from "../../chain/Block.ts";
import type { RpcError } from "../../errors/RpcError.ts";
import { ask } from "../../internal/ask.ts";
import { larger, smaller } from "../../internal/bigint.ts";
import { noBlock } from "../../internal/noBlock.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { getBlockByNumber } from "../../rpc/namespaces/eth/blocks.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import { getTransactionBySenderAndNonce } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Transaction from "../../rpc/shapes/chain/Transaction.ts";
import { isNodeFailure } from "../../transport/nodeFailure.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { type Sent, sentBy } from "./known.ts";
import { once } from "./shared.ts";
import { isFresh, isLongBefore, LONG, SETTLED } from "./signs.ts";

/** Several waits of an account ask for its count at a block once. */
const countAt = (from: Sent["from"], block: bigint, head: Block.Head) =>
  once(head, `count:${from}@${block}`, ask(getTransactionCount(from, block)));

/** How many blocks are asked for, to find one that is two minutes before the head. */
const LOOKS = 3;

/**
 * Whether a nonce was taken already so long ago that no wait is needed to know it: ten blocks below
 * the head and two minutes before it, the head being of this minute. A node that gave the count of a
 * block and not its receipts yet has them by then. It is asked for once, and one that cannot say
 * proves nothing.
 */
export const takenLongAgo: (
  sent: Sent,
  head: Block.Head,
) => Effect.Effect<boolean, never, Transport> = Effect.fnUntraced(
  function* ({ from, nonce }, head) {
    if (!isFresh(head, yield* Clock.currentTimeMillis)) return false;
    let back = SETTLED;
    for (let look = 0; look < LOOKS && back <= head.number; look++) {
      const at = head.number - back;
      const block = yield* once(head, `block:${at}`, ask(getBlockByNumber(at, false)));
      if (block === null) return false;
      const { timestamp } = block;
      if (isLongBefore({ number: at, timestamp }, head)) {
        return (yield* countAt(from, at, head)) > nonce;
      }
      // as many blocks as two minutes have, at the pace of these
      back = (back * LONG) / larger(head.timestamp - timestamp, 1n) + 1n;
    }
    return false;
  },
  Effect.orElseSucceed(() => false),
);

/**
 * How far behind the head the first look is. A full node keeps the state of 128 blocks: the third
 * is 127.
 */
const NEAR = 7n;

/**
 * The block in which the count of an account passed a nonce that is taken at the head. The chain
 * is walked back from there in longer and longer steps, which stays in the recent blocks a node
 * has the state of for as long as it can. `since` is the last block a wait saw the nonce free at:
 * the first step goes no further than the block before it.
 */
const takenAt = Effect.fnUntraced(function* (
  { from, nonce }: Sent,
  since: bigint | undefined,
  head: Block.Head,
): Effect.fn.Return<bigint, Error, Transport> {
  // Before the first block, every nonce is free.
  const isFree = (block: bigint) =>
    block < 0n
      ? Effect.succeed(true)
      : Effect.map(countAt(from, block, head), (count) => count <= nonce);
  const seen = since === undefined || since > head.number ? NEAR : head.number - since + 1n;
  let back = smaller(seen, NEAR);
  let taken = head.number;
  let free = taken - back;
  while (!(yield* isFree(free))) {
    taken = free;
    back = back * 4n + 3n;
    free = head.number - back;
  }
  free = free < 0n ? -1n : free;
  while (taken - free > 1n) {
    const middle = (taken + free) / 2n;
    if (yield* isFree(middle)) free = middle;
    else taken = middle;
  }
  return taken;
});

/**
 * What is known of the transaction that took a nonce: itself, nothing when the block that took
 * it does not hold it, or why the node cannot look.
 */
export type Taker =
  | { readonly transaction: Transaction.Transaction | undefined }
  | { readonly refused: RpcError };

/** What a node says of a block whose state it no longer has, whatever the code it says it with. */
const isGone = ({ message }: RpcError) =>
  /\b(state|trie|pruned|archive|historical)\b/i.test(message);

/**
 * Whether the same question may be answered later: the node limits its requests, it broke, or it is
 * behind another one at the same address and does not have the block yet. A code that no standard
 * defines says nothing of the block either.
 */
const isPassing = (error: RpcError) =>
  !isGone(error) &&
  (isNodeFailure(error) ||
    error.reason._tag === "Unknown" ||
    /\b(header|block) not found\b/i.test(error.message));

/**
 * What a node that has the method says took a nonce, whatever block it is in: it needs the state of
 * none. Only a transaction that is in a block, of that sender and at that very nonce, is an answer.
 */
const namedBy = ({ from, nonce }: Sent): Effect.Effect<Taker | undefined, never, Transport> =>
  ask(getTransactionBySenderAndNonce(from, nonce)).pipe(
    Effect.map((transaction) => {
      if (transaction == null || transaction.blockNumber == null) return undefined;
      const sent = sentBy(transaction);
      return sent?.from === from && sent.nonce === nonce ? { transaction } : undefined;
    }),
    Effect.orElseSucceed(() => undefined),
  );

/** What took a nonce, found in the block that took it. */
const searched = (
  hash: Hash.Hash,
  sent: Sent,
  since: bigint | undefined,
  head: Block.Head,
): Effect.Effect<Taker, Error, Transport> =>
  takenAt(sent, since, head).pipe(
    Effect.flatMap((at) =>
      Effect.flatMap(ask(getBlockByNumber(at, true)), (block) =>
        block === null ? Effect.fail(noBlock(at)) : Effect.succeed(block.transactions),
      ),
    ),
    Effect.map((transactions): Taker => {
      const takers = transactions.filter(
        ({ from, nonce }) => from === sent.from && nonce === sent.nonce,
      );
      const own = takers.find((transaction) => transaction.hash === hash);
      const sure = own ?? takers.find((transaction) => sentBy(transaction) !== undefined);
      return { transaction: sure ?? (takers.length === 1 ? takers[0] : undefined) };
    }),
    Effect.catchTag("RpcError", (refused) =>
      isPassing(refused) ? Effect.fail(refused) : Effect.succeed<Taker>({ refused }),
    ),
  );

/**
 * The transaction that took the nonce of another, the count of their sender being past it.
 *
 * The transaction of `hash` itself, when it is there. Then one that `sentBy` can read took this
 * very nonce. One that it cannot may have used another nonce of the same number: it is the
 * answer only when it is alone. There may be none: an account that runs code can use a nonce
 * without sending a transaction.
 *
 * A node that says it cannot look, since it no longer has the state of a block, is an answer.
 * One that did not get to it is not, and is a failure: the same question may be answered later.
 */
export const takerOf = (
  hash: Hash.Hash,
  sent: Sent,
  since: bigint | undefined,
  head: Block.Head,
): Effect.Effect<Taker, Error, Transport> =>
  Effect.flatMap(namedBy(sent), (named) =>
    named === undefined ? searched(hash, sent, since, head) : Effect.succeed(named),
  );
