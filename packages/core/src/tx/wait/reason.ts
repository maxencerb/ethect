/**
 * Why a mined transaction reverted. A receipt says that it did, and not why: the transaction is
 * run again, before its block and after it.
 *
 * ```text
 * eth_getTransactionByHash(hash)                          what was sent            ┐ sent together
 * eth_getBlockByHash(blockHash)                           the time of its block    ┘
 * eth_call({ from, to, data, … }, block - 1, {}, { number, time })                 ┐ sent together
 * eth_call({ from, to, data, …, gasPrice }, block)                                 ┘
 *   what the two and the receipt say together                                      ../replay.ts
 * ```
 *
 * - **The run before** is given the number and the time of its block: most of what a contract looks
 *   at. A node that takes no field of a block is asked without them.
 * - **The run after** is in its own block, at the price it paid. A sender that cannot pay twice is
 *   run at no price.
 * - A transaction that does not say what it carries, of a type this library does not know, cannot
 *   be run again.
 * - All of it takes ten seconds at most: the receipt has said what matters. What is read first has
 *   four of them, and each run six: what arrived in time counts.
 */
import { Effect, Option, Result } from "effect";
import { ask } from "../../internal/ask.ts";
import { chainOf } from "../../internal/chain.ts";
import { chargesLimit } from "../../internal/chargesLimit.ts";
import { refused } from "../../internal/unserved.ts";
import { getBlockByHash } from "../../rpc/namespaces/eth/blocks.ts";
import { getTransactionByHash } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type * as Transaction from "../../rpc/shapes/chain/Transaction.ts";
import type * as TransactionRequest from "../../rpc/shapes/execution/TransactionRequest.ts";
import * as Transport from "../../transport/service.ts";
import * as Declared from "../declared.ts";
import type { TxReverted } from "../errors.ts";
import { cannotPay, fits, runs, twice, unanswered } from "../replay.ts";
import { type Carried, carriedBy } from "./carried.ts";

/** How long what is read before the two runs may take. */
const PATIENCE = "4 seconds";

/** What a transaction asks for, as a call that pays nothing, with the lists it came with. */
const requestOf = (
  sent: Transaction.Transaction,
  { to, input, value }: Carried,
): TransactionRequest.TransactionRequest => ({
  from: sent.from,
  data: input,
  value,
  ...(sent.gas != null && { gas: sent.gas }),
  ...(to !== null && { to }),
  ...("accessList" in sent && sent.accessList.length > 0 && { accessList: sent.accessList }),
  ...("authorizationList" in sent && { authorizationList: sent.authorizationList }),
  ...("blobVersionedHashes" in sent && { blobVersionedHashes: sent.blobVersionedHashes }),
});

/** What a transaction was given and what it used, on a chain that may charge for the limit. */
const gasOf = Effect.fnUntraced(function* (
  sent: Transaction.Transaction,
  { gasUsed }: Receipt.Receipt,
) {
  const chain = chainOf(yield* Transport.Transport)?.id ?? ("chainId" in sent && sent.chainId);
  return {
    gas: sent.gas,
    gasUsed,
    chargesLimit: chargesLimit(chain || undefined),
    authorizes: "authorizationList" in sent,
  };
});

/** Runs a transaction again, before its block and after it. It never fails. */
const whyOf = Effect.fnUntraced(function* (receipt: Receipt.Receipt) {
  const { blockHash, blockNumber: number, effectiveGasPrice: gasPrice } = receipt;
  const [found, block] = yield* Effect.all(
    [
      Effect.timeoutOption(ask(getTransactionByHash(receipt.transactionHash)), PATIENCE).pipe(
        Effect.result,
      ),
      // a block that cannot be read is not pretended
      Effect.timeoutOption(ask(getBlockByHash(blockHash, false)), PATIENCE).pipe(
        Effect.map(Option.getOrNull),
        Effect.orElseSucceed(() => null),
      ),
    ],
    { concurrency: "unbounded" },
  );
  if (Result.isFailure(found)) return unanswered(found.failure);
  const sent = Option.getOrNull(found.success);
  const carried = sent === null ? undefined : carriedBy(sent);
  if (sent === null || carried === undefined) return unanswered();
  const request = requestOf(sent, carried);
  const spent = yield* gasOf(sent, receipt);
  const plainly = runs(request, number - 1n);
  const known = yield* twice(
    block === null
      ? plainly
      : runs(request, number - 1n, {}, { number, time: block.timestamp }).pipe(
          Effect.catchIf(refused, () => plainly),
        ),
    runs({ ...request, ...(gasPrice != null && { gasPrice }) }, number).pipe(
      Effect.catchIf(cannotPay, () => runs(request, number)),
    ),
    fits(spent),
  );
  if (known.unsure?.replay !== "inconclusive" || known.data !== undefined) return known;
  // it passes both times
  const usedAll = spent.gas === spent.gasUsed && !spent.chargesLimit;
  const hint = usedAll ? "gas" : receipt.transactionIndex === 0 ? "first" : undefined;
  return { unsure: { ...known.unsure, ...(hint && { hint }) } } satisfies Declared.Known;
});

/**
 * The receipts when every transaction succeeded. One that reverted is a failure, with why: a
 * receipt that is given is always of a transaction that succeeded. `callOf` says which call a
 * transaction was, by its place among them, when that is known.
 */
export const succeeded: (
  receipts: ReadonlyArray<Receipt.Receipt>,
  source: Declared.Source,
  callOf: (transaction: number) => number | undefined,
) => Effect.Effect<ReadonlyArray<Receipt.Receipt>, TxReverted<unknown>, Transport.Transport> =
  Effect.fnUntraced(function* (receipts, source, callOf) {
    const index = receipts.findIndex((receipt) => receipt.status === "reverted");
    const reverted = receipts[index];
    if (reverted === undefined) return receipts;
    const known = { call: callOf(index), ...(yield* whyOf(reverted)) };
    return yield* Declared.reverted(known, source, receipts);
  });
