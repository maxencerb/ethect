/**
 * Where an operation stands.
 *
 * ```text
 * bundler   eth_getUserOperationReceipt(hash)       which transaction it is in: a hint
 * node      eth_getTransactionReceipt(transaction)
 *             the logs of the entry point           → included, or reverted and with what
 *   the bundler has no receipt, does not answer, or names a transaction that has nothing of it,
 *   and this program sent the operation:
 * node      operation/fate.ts                       its nonce is used by it: as above
 *                                                   by another one, or it can never run → dropped
 *                                                   nobody says                         → pending
 *                                                   (the next look starts where this one ended)
 * ```
 *
 * That the operation ran, what it did and which logs are its own is read from the receipt the
 * node gives.
 */
import { Effect, Result } from "effect";
import { AbiError } from "../../errors/AbiError.ts";
import { ask as answered } from "../../internal/ask.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { getUserOperationReceipt } from "../../rpc/namespaces/BundlerRpc.ts";
import { getTransactionReceipt } from "../../rpc/namespaces/eth/transactions.ts";
import type { Error, Transport } from "../../transport/service.ts";
import type * as Tx from "../../tx/Tx.ts";
import { ask, type Bundler } from "../bundler/service.ts";
import { fateOf } from "../operation/fate.ts";
import { type Outcome, outcomeOf } from "../operation/logs.ts";
import type { SmartAccount } from "../SmartAccount.ts";
import type { Lanes } from "./lanes.ts";

const pending: Tx.Handle.Status = { _tag: "pending" };
const dropped: Tx.Handle.Status = { _tag: "dropped" };

/** An outcome as `Tx.wait` reads it. */
const settled = (
  { revert }: SmartAccount,
  transaction: Hash.Hash,
  { success, data, logs }: Outcome,
): Tx.Handle.Status => {
  const hashes = [transaction];
  if (success) return { _tag: "included", hashes, logs };
  // The transaction of the bundle is a success: the data is what says that these calls are not.
  const opened = data === "0x" ? undefined : revert?.(data);
  return { _tag: "reverted", hashes, logs, data, ...opened };
};

/** What the operation did in a transaction. `undefined` when it is not in it, or it is in no block. */
const inside = Effect.fnUntraced(function* (
  account: SmartAccount,
  transaction: Hash.Hash,
  hash: Hash.Hash,
) {
  const receipt = yield* answered(getTransactionReceipt(transaction));
  const outcome = receipt && outcomeOf(receipt.logs, account.entryPoint.address, hash);
  return outcome ? settled(account, transaction, outcome) : undefined;
});

export const statusOf: (
  account: SmartAccount,
  lanes: Lanes,
  hash: Hash.Hash,
) => Effect.Effect<Tx.Handle.Status, AbiError | Error, Bundler | Transport> = Effect.fnUntraced(
  function* (account, lanes, hash) {
    const { address: sender, entryPoint } = account;
    const said = yield* Effect.result(ask(answered(getUserOperationReceipt(hash))));
    const named = Result.isSuccess(said) ? said.success?.receipt.transactionHash : undefined;
    const flight = lanes.flight(hash);
    let status = named && (yield* inside(account, named, hash));
    let spent = true;
    if (status === undefined && flight !== undefined) {
      const fate = yield* fateOf({ entryPoint, sender, hash, ...flight });
      if (fate._tag === "ran") status = yield* inside(account, fate.transaction, hash);
      if (fate._tag === "over") {
        status = dropped;
        spent = fate.spent;
      }
      if (fate._tag === "open" && fate.seen !== undefined) flight.since = fate.seen;
    }
    if (status !== undefined) {
      lanes.settled(hash, spent);
      return status;
    }
    // the node has nothing of it yet: what the bundler could not say may be the reason
    if (Result.isFailure(said)) return yield* said.failure;
    return pending;
  },
);
