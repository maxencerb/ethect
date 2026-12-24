/**
 * A transaction that is in no block: who sent it, and what took its nonce.
 *
 * ```text
 * eth_getTransactionByHash(hash)            its sender, its nonce, what it carries
 *
 * what took its nonce, once the count of its sender is past it
 *   eth_getTransactionCount(sender, block)  7 blocks behind the head, then 31, 127, 511, …: until
 *                                           a block at which the nonce was free. Then half way
 *                                           between the two, until they are neighbours
 *   eth_getBlockByNumber(block, true)       the block that took it: the transaction of that sender
 *                                           with that nonce
 * ```
 */
import { Effect } from "effect";
import type * as Block from "../../chain/Block.ts";
import type { RpcError } from "../../errors/RpcError.ts";
import { ask } from "../../internal/ask.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { getBlockByNumber } from "../../rpc/namespaces/eth/blocks.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import { getTransactionByHash } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Transaction from "../../rpc/shapes/chain/Transaction.ts";
import type { Error, Transport } from "../../transport/service.ts";
import type { Carried } from "../Tx.ts";
import { carriedBy } from "./carried.ts";
import { once } from "./shared.ts";

/** Who sent a transaction, and at which nonce. */
export interface Sent {
  readonly from: Address.Address;
  readonly nonce: number;
  /** What it carries, when it is known. */
  readonly call?: Carried | undefined;
  /**
   * Whether its signer said so, and not a node. It may have gone where the node does not see it:
   * a node that does not have it is then no sign that it was lost.
   */
  readonly signed?: boolean;
}

/**
 * A transaction of the node, as what a wait keeps of it. None for one that does not say its
 * nonce, or what it carries: both are of a type this library does not know, whose nonce, when it
 * has one, may not be the one `eth_getTransactionCount` counts. Tempo's accounts have many.
 */
export const sentBy = (
  transaction: Transaction.Transaction,
): (Sent & { readonly call: Carried }) | undefined => {
  const { from, nonce } = transaction;
  const call = carriedBy(transaction);
  return nonce === undefined || call === undefined ? undefined : { from, nonce, call };
};

/** What a node knows of a transaction: who sent it, when it says so, and whether it is in a block. */
export interface Known {
  readonly sent: ReturnType<typeof sentBy>;
  readonly mined: boolean;
}

/** `eth_getTransactionByHash`. None when the node does not know the transaction. */
export const knownOf = (hash: Hash.Hash): Effect.Effect<Known | undefined, Error, Transport> =>
  Effect.map(ask(getTransactionByHash(hash)), (transaction) =>
    transaction === null
      ? undefined
      : { sent: sentBy(transaction), mined: transaction.blockNumber !== null },
  );

/** How far behind the head the first look is. A full node keeps the state of 128 blocks: the third is 127. */
const NEAR = 7n;

const least = (one: bigint, other: bigint) => (one < other ? one : other);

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
  // Before the first block, every nonce is free. Several waits of an account ask for one block once.
  const isFree = (block: bigint) =>
    block < 0n
      ? Effect.succeed(true)
      : Effect.map(
          once(head, `count:${from}@${block}`, ask(getTransactionCount(from, block))),
          (count) => count <= nonce,
        );
  const seen = since === undefined || since > head.number ? NEAR : head.number - since + 1n;
  let back = least(seen, NEAR);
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
 * it does not hold it, or what the node answered instead of looking.
 */
export type Taker =
  | { readonly transaction: Transaction.Transaction | undefined }
  | { readonly refused: RpcError };

/**
 * The transaction that took the nonce of another, the count of their sender being past it.
 *
 * The transaction of `hash` itself, when it is there. Then one that `sentBy` can read took this
 * very nonce. One that it cannot may have used another nonce of the same number: it is the
 * answer only when it is alone. There may be none: an account that runs code can use a nonce
 * without sending a transaction.
 *
 * A node that says it cannot look, such as one that no longer has the state of a block, is an
 * answer. One that limits its requests, or does not answer, is not: that is the failure it is.
 */
export const takerOf = (
  hash: Hash.Hash,
  sent: Sent,
  since: bigint | undefined,
  head: Block.Head,
): Effect.Effect<Taker, Error, Transport> =>
  takenAt(sent, since, head).pipe(
    Effect.flatMap((block) => ask(getBlockByNumber(block, true))),
    Effect.map((block): Taker => {
      const takers = (block?.transactions ?? []).filter(
        ({ from, nonce }) => from === sent.from && nonce === sent.nonce,
      );
      const own = takers.find((transaction) => transaction.hash === hash);
      const sure = own ?? takers.find((transaction) => sentBy(transaction) !== undefined);
      return { transaction: sure ?? (takers.length === 1 ? takers[0] : undefined) };
    }),
    Effect.catchTag("RpcError", (refused) =>
      refused.reason._tag === "LimitExceeded"
        ? Effect.fail(refused)
        : Effect.succeed<Taker>({ refused }),
    ),
  );
