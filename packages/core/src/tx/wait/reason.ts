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
 *
 * A transaction that does not say what it carries, of a type this library does not know, cannot
 * be run again: it is a revert with no data.
 */
import { Effect } from "effect";
import * as Err from "../../contract/Err.ts";
import { ask } from "../../internal/ask.ts";
import type { Constructors } from "../../internal/calls.ts";
import { call } from "../../rpc/namespaces/eth/execution.ts";
import { getTransactionByHash } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Transport } from "../../transport/service.ts";
import * as Declared from "../declared.ts";
import type { TxReverted } from "../errors.ts";
import { why } from "../why.ts";
import { carriedBy } from "./carried.ts";

/** A revert nothing is known of. */
const unknown = (): Declared.Why => ({ reason: Err.decode([], "0x") });

/** A reverted transaction, run again on the block before its own, and why that run reverts. */
const ranAgain = Effect.fnUntraced(function* (receipt: Receipt.Receipt, errors: Constructors) {
  const sent = yield* ask(getTransactionByHash(receipt.transactionHash));
  const carried = sent === null ? undefined : carriedBy(sent);
  if (sent === null || carried === undefined) return unknown();
  const { from, gas } = sent;
  const { to, input, value } = carried;
  const block = receipt.blockNumber - 1n;
  const hidden = {
    from,
    call: { to: to ?? undefined, data: input, value },
    before: [],
    block,
    stateOverride: undefined,
  };
  const request = {
    from,
    data: input,
    value,
    ...(gas !== undefined && { gas }),
    ...(to !== null && { to }),
  };
  return yield* ask(call(request, block)).pipe(
    Effect.andThen(why(errors, "0x", { ...hidden, mined: receipt.blockNumber })),
    Effect.catchReason("RpcError", "ExecutionReverted", ({ data }) =>
      why(errors, data ?? "0x", hidden),
    ),
  );
});

/**
 * Why a transaction reverted. It never fails. A run that does not revert
 * again, a node that no longer has that state and a node that does not answer all leave it unknown:
 * the receipt has said what matters.
 */
const reasonOf = (
  receipt: Receipt.Receipt,
  errors: Constructors,
): Effect.Effect<Declared.Why, never, Transport> =>
  Effect.catch(ranAgain(receipt, errors), () => Effect.succeed(unknown()));

/**
 * The receipts when every transaction succeeded. One that reverted is a failure, with why: a
 * receipt that is given is always of a transaction that succeeded. `callOf` says which call a
 * transaction was, by its place among them, and whether it was alone, when that is known.
 */
export const succeeded: (
  receipts: ReadonlyArray<Receipt.Receipt>,
  source: Declared.Source,
  callOf: (transaction: number) => Omit<Declared.Known, "data">,
) => Effect.Effect<ReadonlyArray<Receipt.Receipt>, TxReverted<unknown>, Transport> =
  Effect.fnUntraced(function* (receipts, source, callOf) {
    const index = receipts.findIndex((receipt) => receipt.status === "reverted");
    const reverted = receipts[index];
    if (reverted === undefined) return receipts;
    const known = callOf(index);
    const said = yield* reasonOf(reverted, Declared.errorsOf(known, source));
    return yield* Declared.reverted(known, source, receipts, said);
  });
