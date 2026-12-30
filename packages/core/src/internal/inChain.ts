/**
 * The receipt of a transaction, once the chain has its block.
 *
 * Some nodes give the receipt of a block that is still being built: those of the chains that publish
 * parts of a block, as the OP Stack does with its Subblocks (Flashblocks). Nothing marks it. Its block
 * hash is of no block, and the block may never be: when its sequencer fails, another one starts again,
 * with other transactions. So a receipt says that something is done once the chain has that very hash
 * at that height.
 *
 * ```text
 * eth_getTransactionReceipt(hash)          none, or that of another one: it is in no block
 * eth_getBlockByNumber(its number)
 *   none                                   the block is not there yet: none
 *   the block of the receipt               the receipt
 *   another one                            it was read before that block was made: read once more, and
 *                                          given when it is of that one
 * ```
 */
import { Effect } from "effect";
import type * as Hash from "../primitives/Hash.ts";
import { getBlockByNumber } from "../rpc/namespaces/eth/blocks.ts";
import { getTransactionReceipt } from "../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type { Error, Transport } from "../transport/service.ts";
import { ask } from "./ask.ts";
import { isOf } from "./isOf.ts";

/**
 * `eth_getTransactionReceipt`: what the node says, for a block of the chain or for one that is being
 * built. None while the transaction is in no block, and from a node that answers with the receipt of
 * another one.
 */
export const saidOf = (
  hash: Hash.Hash,
): Effect.Effect<Receipt.Receipt | undefined, Error, Transport> =>
  Effect.map(ask(getTransactionReceipt(hash)), (receipt) =>
    receipt !== null && isOf(hash, receipt.transactionHash) ? receipt : undefined,
  );

/** The hash that the chain has at a height. None when it has no block there. */
export const hashAt = (number: bigint): Effect.Effect<Hash.Hash | undefined, Error, Transport> =>
  Effect.map(ask(getBlockByNumber(number, false)), (block) => block?.hash ?? undefined);

/** The receipt of a transaction, once the chain has its block. None before that. */
export const receiptOf: (
  hash: Hash.Hash,
) => Effect.Effect<Receipt.Receipt | undefined, Error, Transport> = Effect.fnUntraced(
  function* (hash) {
    const read = saidOf(hash);
    const receipt = yield* read;
    if (receipt === undefined) return undefined;
    const block = yield* hashAt(receipt.blockNumber);
    if (block === undefined || block === receipt.blockHash) return block && receipt;
    const again = yield* read;
    return again?.blockHash === block ? again : undefined;
  },
);
