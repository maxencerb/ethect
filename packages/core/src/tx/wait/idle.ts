/**
 * A batch that ran nothing. The account runs its batch by calling itself: once its code is gone,
 * that call succeeds and does nothing. The receipt is a success, and its gas tells.
 *
 * ```text
 * gasUsed is not what the data alone costs    it ran: no request, the usual case
 * gasUsed is that, to the unit                asked together, at the block of the receipt
 *   eth_getCode(from)                         code: it ran
 *   eth_getTransactionCount(from)             the next nonce is not the one after the batch: the
 *                                             code may have changed after it, and nothing is said
 *   no code, and the batch was the last       it ran nothing
 * ```
 *
 * Every doubt is a success: a node that does not answer, or a chain that counts gas in another way,
 * as Arbitrum, Monad and zkSync do.
 */
import { Effect } from "effect";
import { isBatch } from "../../delegation/batch.ts";
import { getCode, getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import { nonceAt } from "../nonceAt.ts";
import type { Transactions } from "../Tx.ts";

/**
 * Whether that is what a transaction to oneself that runs nothing uses, for its data. Before
 * Glamsterdam 21,000, and 10 per zero and 40 per other byte (EIP-7623). Since then 12,000, and 64
 * per byte (EIP-2780, EIP-7976).
 */
const isIdle = (gasUsed: bigint, data: Hex.Hex): boolean => {
  let cost = 21_000n;
  for (let at = 2; at < data.length; at += 2) cost += data.startsWith("00", at) ? 10n : 40n;
  return gasUsed === cost || gasUsed === 12_000n + 32n * BigInt(data.length - 2);
};

/**
 * Why none of the calls of a batch ran, once it is sure. It never fails. The batch may be one of several
 * transactions: a list with a deployment in it is cut in more than one.
 */
export const idle = Effect.fnUntraced(function* (
  pending: Transactions,
  receipt: Receipt.Receipt,
  index: number,
) {
  const { from, hashes } = pending;
  const batch = pending.calls?.[index];
  const nonce = nonceAt(pending, index);
  if (nonce === undefined || batch === undefined) return undefined;
  if (batch.to?.toLowerCase() !== from.toLowerCase()) return undefined;
  if (!isBatch(batch.data) || !isIdle(receipt.gasUsed, batch.data)) return undefined;
  const [code, next] = yield* Effect.all(
    [getCode(from, receipt.blockNumber), getTransactionCount(from, receipt.blockNumber)],
    { concurrency: "unbounded" },
  ).pipe(
    Effect.timeout("4 seconds"),
    Effect.orElseSucceed(() => []),
  );
  const which = hashes.length === 1 ? "" : ` of ${hashes[index]}`;
  return code === "0x" && next === nonce + 1
    ? `None of the calls${which} ran: ${from} had no code to run the batch with when it was mined. Another program or wallet with the same key removed it before, as a revoke does. Send them again through \`Delegation.batching\`: it gives the account its code again`
    : undefined;
});
