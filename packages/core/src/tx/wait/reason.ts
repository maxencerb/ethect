/**
 * Why a mined transaction reverted. A receipt says that it did, and not why: the transaction is
 * run again, before its block and after it.
 *
 * ```text
 * eth_getTransactionByHash(hash)                          what was sent            ┐ sent together
 * eth_getBlockByHash(blockHash)                           the time of its block    ┘
 * eth_call({ from, to, data, … }, block - 1, {}, { number, time })                 ┐ sent together
 * eth_call({ from, to, data, …, gasPrice }, block)                                 ┘
 *   what the two say together                                                      ../replay.ts
 * ```
 *
 * - **The run before** is given the number and the time of its block: most of what a contract looks
 *   at. A node that takes no field of a block is asked without them.
 * - **The run after** is in its own block, at the price it paid. A sender that cannot pay twice is
 *   run at no price.
 * - A transaction that does not say what it carries, of a type this library does not know, cannot
 *   be run again.
 * - All of it takes ten seconds at most: the receipt has said what matters.
 */
import { Effect } from "effect";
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
import { runs, twice, unanswered } from "../replay.ts";
import { type Carried, carriedBy } from "./carried.ts";

const PATIENCE = "10 seconds";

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

const cannotPay = (error: Transport.Error): boolean => /insufficient funds/i.test(error.message);

/** What the receipt says of a transaction that passes both times it is run again. */
const hintOf = Effect.fnUntraced(function* (
  sent: Transaction.Transaction,
  { gasUsed, transactionIndex }: Receipt.Receipt,
) {
  const chain = chainOf(yield* Transport.Transport)?.id ?? ("chainId" in sent && sent.chainId);
  if (sent.gas === gasUsed && !chargesLimit(chain || undefined)) return "gas" as const;
  return transactionIndex === 0 ? ("first" as const) : undefined;
});

/** Runs a transaction again, before its block and after it. */
const ranAgain = Effect.fnUntraced(function* (receipt: Receipt.Receipt) {
  const { blockHash, blockNumber: number, effectiveGasPrice: gasPrice } = receipt;
  const [sent, block] = yield* Effect.all(
    [
      ask(getTransactionByHash(receipt.transactionHash)),
      // a block that cannot be read is not pretended
      Effect.orElseSucceed(ask(getBlockByHash(blockHash, false)), () => null),
    ],
    { concurrency: "unbounded" },
  );
  const carried = sent === null ? undefined : carriedBy(sent);
  if (sent === null || carried === undefined) return unanswered();
  const request = requestOf(sent, carried);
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
  );
  if (known.unsure?.replay !== "inconclusive" || known.data !== undefined) return known;
  const hint = yield* hintOf(sent, receipt);
  return { unsure: { ...known.unsure, ...(hint && { hint }) } };
});

/**
 * Why a transaction reverted, as far as a node can say. It never fails, and never waits for long:
 * a node that does not answer leaves the reason unexplained.
 */
const whyOf = (
  receipt: Receipt.Receipt,
): Effect.Effect<Declared.Known, never, Transport.Transport> =>
  ranAgain(receipt).pipe(
    Effect.catch((cause) => Effect.succeed(unanswered(cause))),
    Effect.timeoutOrElse({ duration: PATIENCE, orElse: () => Effect.succeed(unanswered()) }),
  );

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
