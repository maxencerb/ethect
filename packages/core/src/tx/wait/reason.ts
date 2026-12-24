/**
 * Why a mined transaction reverted. A receipt says that it did, and not why: the transaction is
 * run again, where it can be.
 *
 * ```text
 * eth_getTransactionByHash(hash)                           what was sent
 * eth_call({ from, to, data, value, gas }, block - 1)      run again, on the block before its own
 *   it reverts          → the revert data                                    declared.ts reads it
 *   anything else       → a revert with no data
 * ```
 *
 * A transaction that does not say what it carries, of a type this library does not know, cannot
 * be run again: it is a revert with no data.
 */
import { Effect } from "effect";
import { ask } from "../../internal/ask.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { call } from "../../rpc/namespaces/eth/execution.ts";
import { getTransactionByHash } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Transport } from "../../transport/service.ts";
import * as Declared from "../declared.ts";
import type { TxReverted } from "../errors.ts";
import { carriedBy } from "./known.ts";

/** The data of a revert nothing is known of. */
const unknown = (): Hex.Hex => "0x";

/** A reverted transaction, run again on the block before its own: it fails as that run does. */
const ranAgain = Effect.fnUntraced(function* (receipt: Receipt.Receipt) {
  const sent = yield* ask(getTransactionByHash(receipt.transactionHash));
  const carried = sent === null ? undefined : carriedBy(sent);
  if (sent === null || carried === undefined) return unknown();
  const { from, gas } = sent;
  const { to, data, value } = carried;
  const request = {
    from,
    ...(to !== undefined && { to }),
    data,
    value,
    ...(gas !== undefined && { gas }),
  };
  return yield* Effect.as(ask(call(request, receipt.blockNumber - 1n)), unknown());
});

/**
 * The data a reverted transaction reverted with. It never fails. A run that does not revert
 * again, a node that no longer has that state and a node that does not answer all leave it empty:
 * the receipt has said what matters.
 */
const dataOf = (receipt: Receipt.Receipt): Effect.Effect<Hex.Hex, never, Transport> =>
  ranAgain(receipt).pipe(
    Effect.catchReason("RpcError", "ExecutionReverted", ({ data }) =>
      Effect.succeed(data ?? unknown()),
    ),
    Effect.catch(() => Effect.succeed(unknown())),
  );

/**
 * The receipts when no transaction reverted. One that did is a failure, with why: a receipt that
 * is given is always of a transaction that succeeded. `places` are those of the transactions, in
 * order, with nothing for one that is in no block. `callOf` says which call a transaction was,
 * by its place among them, when that is known.
 */
export const succeeded: (
  places: ReadonlyArray<Receipt.Receipt | undefined>,
  source: Declared.Source,
  callOf: (transaction: number) => number | undefined,
) => Effect.Effect<ReadonlyArray<Receipt.Receipt>, TxReverted<unknown>, Transport> =
  Effect.fnUntraced(function* (places, source, callOf) {
    const receipts = places.flatMap((receipt) => receipt ?? []);
    const index = places.findIndex((receipt) => receipt?.status === "reverted");
    const reverted = places[index];
    if (reverted === undefined) return receipts;
    const known = { call: callOf(index), data: yield* dataOf(reverted) };
    return yield* Declared.reverted(known, source, receipts);
  });
