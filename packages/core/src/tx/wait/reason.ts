/**
 * Why a mined transaction reverted. A receipt says that it did, and not why: the transaction is
 * run again, where it can be.
 *
 * ```text
 * eth_getTransactionByHash(hash)                           what was sent
 * eth_call({ from, to, data, value, gas }, block - 1)      run again, on the block before its own
 *   it reverts          → the revert data, read with the errors given (`why.ts`)
 *   it passes           → an error that knows of a revert with no data looks in its own block:
 *                         a contract deployed there since, `Deploy.AlreadyDeployed`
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
import { TxReverted } from "../errors.ts";
import { type Known, why } from "../why.ts";

/** A revert nothing is known of. */
const unknown = (): Known => ({ reason: Err.decode([], "0x") });

/** A reverted transaction, run again on the block before its own, and why that run reverts. */
const ranAgain = Effect.fnUntraced(function* (receipt: Receipt.Receipt, errors: Constructors) {
  const sent = yield* ask(getTransactionByHash(receipt.transactionHash));
  if (sent === null) return unknown();
  const { from, to, input, value, gas } = sent;
  const request = { from, data: input, value, gas, ...(to !== null && { to }) };
  const block = receipt.blockNumber - 1n;
  const hidden = {
    from,
    call: { to: to ?? undefined, data: input, value },
    before: [],
    block,
    stateOverride: undefined,
  };
  return yield* ask(call(request, block)).pipe(
    Effect.andThen(why(errors, "0x", { ...hidden, mined: receipt.blockNumber })),
    Effect.catchReason("RpcError", "ExecutionReverted", ({ data }) =>
      why(errors, data ?? "0x", hidden),
    ),
  );
});

/**
 * What a reverted transaction reverted with: one of `errors`, or a plain revert. It never
 * fails. A run that does not revert again, a node that no longer has that state and a node that
 * does not answer all leave the reason unknown: the receipt has said what matters.
 */
export const reasonOf = (
  receipt: Receipt.Receipt,
  errors: Constructors,
): Effect.Effect<Known, never, Transport> =>
  Effect.catch(ranAgain(receipt, errors), () => Effect.succeed(unknown()));

/**
 * The receipts when every transaction succeeded. One that reverted is a failure, with why: a
 * receipt that is given is always of a transaction that succeeded. Which call it was is said
 * when the transactions are one per call, in order.
 */
export const succeeded: (
  receipts: ReadonlyArray<Receipt.Receipt>,
  errors: Constructors,
  perCall: boolean,
) => Effect.Effect<ReadonlyArray<Receipt.Receipt>, TxReverted<unknown>, Transport> =
  Effect.fnUntraced(function* (receipts, errors, perCall) {
    const call = receipts.findIndex((receipt) => receipt.status === "reverted");
    const reverted = receipts[call];
    if (reverted === undefined) return receipts;
    const known = yield* reasonOf(reverted, errors);
    return yield* new TxReverted({ ...known, receipts, ...(perCall && { call }) });
  });
