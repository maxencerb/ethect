/**
 * Where an operation stands.
 *
 * ```text
 * bundler   eth_getUserOperationReceipt(hash)       which transaction it is in: a hint
 * node      eth_getTransactionReceipt(transaction)
 *             the logs of the entry point           → included, or reverted and with what: a call,
 *                                                     or a paymaster that could not take its due
 *   the bundler has no receipt, does not answer, or names a transaction that has nothing of it,
 *   and this program sent the operation:
 * node      operation/fate.ts                       its nonce is used by it: as above
 *                                                   by another one: dropped, and which transaction
 *                                                   has that one
 *                                                   it can never run                    → dropped
 *                                                   nobody says                         → below
 *                                                   (the next look starts where this one ended)
 * bundler   eth_getUserOperationByHash(hash)        it has it, or does not say          → pending
 *                                                   it does not: 3 looks in a row, and for two
 *                                                   minutes                             → UnknownBatch
 * ```
 *
 * That the operation ran, what it did and which logs are its own is read from the receipt the
 * node gives.
 */
import { Clock, Effect, Result } from "effect";
import { AbiError } from "../../errors/AbiError.ts";
import { ask as answered } from "../../internal/ask.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import {
  getUserOperationByHash,
  getUserOperationReceipt,
} from "../../rpc/namespaces/BundlerRpc.ts";
import { getTransactionReceipt } from "../../rpc/namespaces/eth/transactions.ts";
import { SignerError } from "../../signer/errors.ts";
import type { Error, Transport } from "../../transport/service.ts";
import type * as Tx from "../../tx/Tx.ts";
import { FORGOTTEN, isSure, seen, type Sign } from "../../tx/wait/signs.ts";
import { ask, type Bundler } from "../bundler/service.ts";
import { fateOf } from "../operation/fate.ts";
import { type Outcome, outcomeOf } from "../operation/logs.ts";
import type { SmartAccount } from "../SmartAccount.ts";
import type { Lanes } from "./lanes.ts";

const pending: Tx.Handle.Status = { _tag: "pending" };

/**
 * What undid the calls of an operation, when that may be its paymaster: it takes its due after
 * them, and the entry point undoes them when it cannot. From 0.7 the entry point logs it. 0.6 logs
 * nothing, as for a call that reverted without data.
 */
const undoneBy = (
  { entryPoint }: SmartAccount,
  { data, paymaster, unpaid }: Outcome,
): { readonly undone: string; readonly data: Hex.Hex } | undefined => {
  if (paymaster === undefined) return undefined;
  if (unpaid !== undefined) {
    return {
      undone: `The calls ran, and were undone: the paymaster ${paymaster} could not take its due after them`,
      data: unpaid,
    };
  }
  if (entryPoint.version !== "0.6" || data !== "0x") return undefined;
  return {
    undone: `The calls were undone. Either one of them reverted without data, or they all ran and the paymaster ${paymaster} could not take its due: look at what the account approved to it`,
    data,
  };
};

/** An outcome as `Tx.wait` reads it. */
const settled = (
  account: SmartAccount,
  transaction: Hash.Hash,
  outcome: Outcome,
): Tx.Handle.Status => {
  const { success, data, logs } = outcome;
  const { revert } = account;
  const hashes = [transaction];
  if (success) return { _tag: "included", hashes, logs };
  const undone = undoneBy(account, outcome);
  if (undone !== undefined) return { _tag: "reverted", hashes, logs, ...undone };
  // The transaction of the bundle is a success: the data is what says that these calls are not.
  const opened = data === "0x" ? undefined : revert?.(data);
  return { _tag: "reverted", hashes, logs, data, ...opened };
};

/**
 * What the operation did in a transaction. `undefined` when it is not in it, or it is in no block.
 */
const inside = Effect.fnUntraced(function* (
  account: SmartAccount,
  transaction: Hash.Hash,
  hash: Hash.Hash,
) {
  const receipt = yield* answered(getTransactionReceipt(transaction));
  const outcome = receipt && outcomeOf(receipt.logs, account.entryPoint.address, hash);
  return outcome ? settled(account, transaction, outcome) : undefined;
});

/**
 * Whether nobody knows an operation, and has not for two minutes. A bundler may have lost it, or
 * never got it: the chain says nothing of it either, so it may still run.
 */
const isForgotten = Effect.fnUntraced(function* (hash: Hash.Hash, unknown: Unknown) {
  const known = yield* Effect.result(ask(answered(getUserOperationByHash(hash))));
  // a bundler that does not say proves nothing
  if (Result.isFailure(known)) return false;
  if (known.success !== null) {
    unknown.delete(hash);
    return false;
  }
  const now = yield* Clock.currentTimeMillis;
  const sign = seen(unknown.get(hash), now);
  unknown.set(hash, sign);
  return isSure(sign, now, FORGOTTEN);
});

/** The operations the bundler did not know at the last look, and since when. */
export type Unknown = Map<Hash.Hash, Sign>;

export const statusOf: (
  account: SmartAccount,
  lanes: Lanes,
  unknown: Unknown,
  hash: Hash.Hash,
) => Effect.Effect<Tx.Handle.Status, AbiError | SignerError | Error, Bundler | Transport> =
  Effect.fnUntraced(function* (account, lanes, unknown, hash) {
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
        const { by } = fate;
        status = { _tag: "dropped", ...(by !== undefined && { replacedBy: by }) };
        spent = by !== undefined;
      }
      if (fate._tag === "open" && fate.seen !== undefined) flight.since = fate.seen;
    }
    if (status !== undefined) {
      unknown.delete(hash);
      lanes.settled(hash, spent);
      return status;
    }
    // the node has nothing of it yet: what the bundler could not say may be the reason
    if (Result.isFailure(said)) return yield* said.failure;
    if (named === undefined && (yield* isForgotten(hash, unknown))) {
      return yield* new SignerError({
        reason: { _tag: "UnknownBatch" },
        message: `The bundler does not know the operation ${hash}, and the chain does not show that it ran`,
      });
    }
    return pending;
  });
