/**
 * Why a mined transaction reverted. A receipt says that it did, and not why: the transaction is
 * run again, where it can be.
 *
 * ```text
 * eth_getTransactionByHash(hash)                           what was sent
 * eth_call({ from, to, data, value, gas }, block - 1)      run again, on the block before its own
 *   it reverts          → the revert data, read with the errors given
 *   anything else       → a revert with no data
 * the receipt's gasUsed is the gas of what was sent        it ran out of gas
 *   the chain charges for the limit (Monad)                nobody can tell: it is not said
 * ```
 */
import { Effect } from "effect";
import * as Err from "../../contract/Err.ts";
import { ask } from "../../internal/ask.ts";
import { chargesLimit } from "../../internal/chargesLimit.ts";
import type { Constructors } from "../../internal/calls.ts";
import { call } from "../../rpc/namespaces/eth/execution.ts";
import { getTransactionByHash } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Transport } from "../../transport/service.ts";
import { TxReverted } from "../errors.ts";

/** A revert nothing is known of. */
const unknown = () => Err.decode([], "0x");

/** What a node has of a transaction. */
type Sent = NonNullable<(typeof getTransactionByHash)["result"]["Type"]>;

/**
 * What a reverted transaction reverts with when it is run again on the block before its own:
 * one of `errors`, or a plain revert. It never fails. A run that does not revert again, a node
 * that no longer has that state and a node that does not answer all leave the reason unknown:
 * the receipt has said what matters.
 */
const ranAgain = (
  { from, to, input, value, gas }: Sent,
  { blockNumber }: Receipt.Receipt,
  errors: Constructors,
): Effect.Effect<unknown, never, Transport> =>
  ask(call({ from, data: input, value, gas, ...(to !== null && { to }) }, blockNumber - 1n)).pipe(
    Effect.as(unknown()),
    Effect.catchReason("RpcError", "ExecutionReverted", ({ data }) =>
      Effect.succeed(Err.decode(errors, data ?? "0x")),
    ),
    Effect.catch(() => Effect.succeed(unknown())),
  );

/** Whether a reverted transaction used all the gas it was given. */
const ranOut = (sent: Sent, { gasUsed }: Receipt.Receipt): boolean =>
  gasUsed >= sent.gas && !("chainId" in sent && chargesLimit(sent.chainId));

/** Why a transaction reverted, as far as the node can tell. It never fails. */
const why = Effect.fnUntraced(function* (receipt: Receipt.Receipt, errors: Constructors) {
  const sent = yield* ask(getTransactionByHash(receipt.transactionHash)).pipe(
    Effect.catch(() => Effect.succeed(null)),
  );
  if (sent === null) return { reason: unknown() };
  const reason = yield* ranAgain(sent, receipt, errors);
  return { reason, ...(ranOut(sent, receipt) && { outOfGas: true as const }) };
});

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
    const found = yield* why(reverted, errors);
    return yield* new TxReverted({ ...found, receipts, ...(perCall && { call }) });
  });
