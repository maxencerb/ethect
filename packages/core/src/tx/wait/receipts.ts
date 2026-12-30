/**
 * The receipt of a transaction that is waited for.
 *
 * ```text
 * eth_getTransactionReceipt(hash)        one transaction: in whichever block it is
 * eth_getBlockReceipts(head)             every transaction of the head, once for all the waits
 *                                        of the transport, when more than eight are waited for
 * ```
 */
import { Effect } from "effect";
import type * as Block from "../../chain/Block.ts";
import { ask } from "../../internal/ask.ts";
import { unserved } from "../../internal/unserved.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { getBlockReceipts } from "../../rpc/namespaces/eth/blocks.ts";
import { getTransactionReceipt } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { once, shared } from "./shared.ts";

/** How many transactions are waited for on a transport before a block's receipts are asked for at once. */
const POOLED = 8;

/** `eth_getTransactionReceipt`. None while the transaction is in no block. */
export const of = (hash: Hash.Hash): Effect.Effect<Receipt.Receipt | undefined, Error, Transport> =>
  Effect.map(ask(getTransactionReceipt(hash)), (receipt) => receipt ?? undefined);

/**
 * `eth_getBlockReceipts`, asked once for every wait. None from a node that does not have the
 * block yet, and at a head where the request failed: each receipt is then asked for on its own. A
 * node without the method is not asked for it again.
 */
const ofBlock = Effect.fnUntraced(function* (head: Block.Head) {
  const state = yield* shared;
  if (!state.blockReceipts) return undefined;
  const receipts = ask(getBlockReceipts({ blockHash: head.hash })).pipe(
    Effect.map((receipts) => receipts ?? undefined),
    // an answer for this head: the other waits do not ask it again
    Effect.catchTag("RpcError", (error) =>
      Effect.sync(() => {
        if (unserved(error)) state.blockReceipts = false;
        return undefined;
      }),
    ),
  );
  return yield* once(head, "receipts", receipts);
});

/**
 * The receipt of a transaction, looked for at a head. `absentAt` is the head at which it was
 * last found in no block.
 *
 * A transaction that was in no block at the head before is in this one or in none yet, so the
 * receipts of this block say which. When many are waited for, that is one request for them all.
 * Any other transaction is asked for by its hash.
 */
export const at: (
  hash: Hash.Hash,
  head: Block.Head,
  absentAt: Hash.Hash | undefined,
) => Effect.Effect<Receipt.Receipt | undefined, Error, Transport> = Effect.fnUntraced(
  function* (hash, head, absentAt) {
    const { followed } = yield* shared;
    if (absentAt === head.parentHash && followed > POOLED) {
      const receipts = yield* ofBlock(head);
      if (receipts !== undefined) return receipts.find((one) => one.transactionHash === hash);
    }
    return yield* of(hash);
  },
);
