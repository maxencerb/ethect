/**
 * Why a mined transaction reverted. A receipt says that it did, and not why: the transaction is
 * run again, where it can be.
 *
 * ```text
 * eth_getTransactionByHash(hash)                           what was sent
 * eth_call({ from, to, data, value, gas }, block - 1)      run again, on the block before its own
 *   it reverts          → the revert data, read with the errors given
 *   anything else       → a revert with no data
 * ```
 */
import { Effect } from "effect";
import * as Err from "../../contract/Err.ts";
import { ask } from "../../internal/ask.ts";
import type { Constructors } from "../../internal/calls.ts";
import { call } from "../../rpc/namespaces/eth/execution.ts";
import { getTransactionByHash } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Transport } from "../../transport/service.ts";
import type { Declared } from "../declared.ts";
import { TxReverted } from "../errors.ts";

/** A revert nothing is known of. */
const unknown = () => Err.decode([], "0x");

/** A reverted transaction, run again on the block before its own: it fails as that run does. */
const ranAgain = Effect.fnUntraced(function* (receipt: Receipt.Receipt) {
  const sent = yield* ask(getTransactionByHash(receipt.transactionHash));
  if (sent === null) return unknown();
  const { from, to, input, value, gas } = sent;
  const request = { from, data: input, value, gas, ...(to !== null && { to }) };
  return yield* Effect.as(ask(call(request, receipt.blockNumber - 1n)), unknown());
});

/**
 * What a reverted transaction reverted with: one of `errors`, or a plain revert. It never
 * fails. A run that does not revert again, a node that no longer has that state and a node that
 * does not answer all leave the reason unknown: the receipt has said what matters.
 */
export const reasonOf = (
  receipt: Receipt.Receipt,
  errors: Constructors,
): Effect.Effect<unknown, never, Transport> =>
  ranAgain(receipt).pipe(
    Effect.catchReason("RpcError", "ExecutionReverted", ({ data }) =>
      Effect.succeed(Err.decode(errors, data ?? "0x")),
    ),
    Effect.catch(() => Effect.succeed(unknown())),
  );

/**
 * The receipts when every transaction succeeded. One that reverted is a failure, with why: a
 * receipt that is given is always of a transaction that succeeded. `callOf` says which call a
 * transaction was, by its place among them, when that is known.
 */
export const succeeded: (
  receipts: ReadonlyArray<Receipt.Receipt>,
  declared: Declared,
  callOf: (transaction: number) => number | undefined,
) => Effect.Effect<ReadonlyArray<Receipt.Receipt>, TxReverted<unknown>, Transport> =
  Effect.fnUntraced(function* (receipts, declared, callOf) {
    const index = receipts.findIndex((receipt) => receipt.status === "reverted");
    const reverted = receipts[index];
    if (reverted === undefined) return receipts;
    const call = callOf(index);
    const reason = yield* reasonOf(reverted, declared(call));
    return yield* new TxReverted({ reason, receipts, ...(call !== undefined && { call }) });
  });
