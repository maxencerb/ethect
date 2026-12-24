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
 * One that carried authorizations (EIP-7702) is run with them, and with the nonce its sender had:
 * without the code they give, the call does something else. One that carried blobs (EIP-4844) is
 * run with their names, which a contract can read.
 */
import { Effect } from "effect";
import { type Opened, opened } from "../../delegation/batch.ts";
import { ask } from "../../internal/ask.ts";
import { set } from "../../internal/fields.ts";
import { call } from "../../rpc/namespaces/eth/execution.ts";
import { getTransactionByHash } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Transport } from "../../transport/service.ts";
import * as Declared from "../declared.ts";
import type { TxReverted } from "../errors.ts";
import type * as Tx from "../Tx.ts";

/** A revert nothing is known of. */
const unknown: Opened = { data: "0x" };

/**
 * A reverted transaction, run again on the block before its own: what that run reverts with.
 * That of calls an account ran as one is opened: it says which call reverted, or holds its data.
 * The account runs them by calling itself. A wallet may send a call that is alone in its batch as
 * a transaction like any other: what the contract it calls reverts with is left as it is.
 */
const ranAgain = Effect.fnUntraced(function* (receipt: Receipt.Receipt, atomic: boolean) {
  const sent = yield* ask(getTransactionByHash(receipt.transactionHash));
  if (sent === null) return unknown;
  const { from, to, input, value, gas, nonce } = sent;
  const { authorizationList, blobVersionedHashes }: Tx.Fields = sent;
  const request = {
    from,
    data: input,
    value,
    gas,
    ...(to !== null && { to }),
    ...set({ authorizationList, blobVersionedHashes }),
  };
  const block = receipt.blockNumber - 1n;
  const again =
    authorizationList === undefined
      ? call(request, block)
      : call(request, block, { [from]: { nonce } });
  return yield* ask(again).pipe(
    Effect.as(unknown),
    Effect.catchReason("RpcError", "ExecutionReverted", ({ data = "0x" }) =>
      Effect.succeed(atomic && to === from ? opened(input, data) : { data }),
    ),
  );
});

/**
 * What a reverted transaction reverted with. It never fails. A run that does not revert again, a
 * node that no longer has that state and a node that does not answer all leave it empty: the
 * receipt has said what matters.
 */
const foundOf = (
  receipt: Receipt.Receipt,
  atomic: boolean,
): Effect.Effect<Opened, never, Transport> =>
  Effect.catch(ranAgain(receipt, atomic), () => Effect.succeed(unknown));

/**
 * The receipts when every transaction succeeded. One that reverted is a failure, with why: a
 * receipt that is given is always of a transaction that succeeded. `callOf` says which call a
 * transaction was, by its place among them, when that is known. In an `atomic` one, which may
 * carry several calls, what the account gave may say it instead.
 */
export const succeeded: (
  receipts: ReadonlyArray<Receipt.Receipt>,
  source: Declared.Source,
  callOf: (transaction: number) => number | undefined,
  atomic?: boolean,
) => Effect.Effect<ReadonlyArray<Receipt.Receipt>, TxReverted<unknown>, Transport> =
  Effect.fnUntraced(function* (receipts, source, callOf, atomic = false) {
    const index = receipts.findIndex((receipt) => receipt.status === "reverted");
    const reverted = receipts[index];
    if (reverted === undefined) return receipts;
    const found = yield* foundOf(reverted, atomic);
    const known = { ...found, call: callOf(index) ?? found.call };
    return yield* Declared.reverted(known, source, receipts);
  });
