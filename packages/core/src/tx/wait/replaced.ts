/**
 * A transaction that is in no block: who sent it, and what took its nonce.
 *
 * ```text
 * eth_getTransactionByHash(hash)            its sender, its nonce, what it carries
 * eth_getBlockByNumber(n, true)             each block since the nonce was last seen free:
 *                                           the transaction of that sender with that nonce
 * ```
 */
import { Effect } from "effect";
import type * as Block from "../../chain/Block.ts";
import { ask } from "../../internal/ask.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { getBlockByNumber } from "../../rpc/namespaces/eth/blocks.ts";
import { getTransactionByHash } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Transaction from "../../rpc/shapes/chain/Transaction.ts";
import type { Error, Transport } from "../../transport/service.ts";

/** Who sent a transaction, and at which nonce. */
export interface Sent {
  readonly from: Address.Address;
  readonly nonce: number;
  /**
   * What it carries, when the node said: its target, its data and its value. The same from
   * another hash is the same transaction with other fees.
   */
  readonly carries?: string;
}

/** How far back a replacement is looked for: what `Block.watch` remembers. */
const REMEMBERED = 256n;

/** How many blocks are read at once. */
const TOGETHER = 16;

/** A transaction of the node, as what a wait keeps of it. */
export const sentBy = ({
  from,
  nonce,
  to,
  input,
  value,
}: Transaction.Transaction): Required<Sent> => ({
  from,
  nonce,
  carries: `${to ?? ""}:${input}:${value}`,
});

/** What a node knows of a transaction: who sent it, and whether it is in a block. */
export interface Known {
  readonly sent: Required<Sent>;
  readonly mined: boolean;
}

/** `eth_getTransactionByHash`. None when the node does not know the transaction. */
export const knownOf = (hash: Hash.Hash): Effect.Effect<Known | undefined, Error, Transport> =>
  Effect.map(ask(getTransactionByHash(hash)), (transaction) =>
    transaction === null
      ? undefined
      : { sent: sentBy(transaction), mined: transaction.blockNumber !== null },
  );

/**
 * The transaction that took a nonce, among those of the blocks from `since` to the head. None
 * when no block of these has it: the nonce was taken before.
 */
export const takerOf = (
  { from, nonce }: Sent,
  since: bigint,
  head: Block.Head,
): Effect.Effect<Transaction.Transaction | undefined, Error, Transport> => {
  const start = since > head.number - REMEMBERED ? since : head.number - REMEMBERED + 1n;
  const heights = Array.from(
    { length: Math.max(0, Number(head.number - start) + 1) },
    (_, index) => start + BigInt(index),
  );
  return Effect.map(
    Effect.forEach(heights, (height) => ask(getBlockByNumber(height, true)), {
      concurrency: TOGETHER,
    }),
    (blocks) =>
      blocks
        .flatMap((block) => block?.transactions ?? [])
        .find((transaction) => transaction.from === from && transaction.nonce === nonce),
  );
};
