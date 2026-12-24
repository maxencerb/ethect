/**
 * Where an operation stands.
 *
 * ```text
 * bundler   eth_getUserOperationReceipt(hash)       the transaction it is in
 *   none, and this program sent it:
 *   node    eth_call getNonce(sender, key)          still the nonce of the operation → pending
 *   node    eth_getLogs(UserOperationEvent, hash)   the nonce is used: by it, or by another one
 *             nothing, at two looks in a row        → dropped
 * node      eth_getTransactionReceipt(transaction)
 *             none yet: the bundler is ahead        → pending
 *             the logs of the entry point           → included, or reverted and with what
 * ```
 *
 * The bundler only says which transaction. That the operation ran, what it did and which logs are
 * its own is read from the receipt the node gives.
 */
import { Effect } from "effect";
import { AbiError } from "../../errors/AbiError.ts";
import { ask as answered } from "../../internal/ask.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { getUserOperationReceipt } from "../../rpc/namespaces/BundlerRpc.ts";
import { getLogs } from "../../rpc/namespaces/eth/filters.ts";
import { getTransactionReceipt } from "../../rpc/namespaces/eth/transactions.ts";
import type { Error, Transport } from "../../transport/service.ts";
import type * as Tx from "../../tx/Tx.ts";
import { ask, type Bundler } from "../bundler/service.ts";
import { type Outcome, outcomeOf, RAN } from "../operation/logs.ts";
import type { SmartAccount } from "../SmartAccount.ts";
import type { Flight, Lanes } from "./lanes.ts";

const pending: Tx.Handle.Status = { _tag: "pending" };
const dropped: Tx.Handle.Status = { _tag: "dropped" };

/** The transaction an operation this program sent is in, found on the node. */
const found = Effect.fnUntraced(function* (
  { entryPoint }: SmartAccount,
  hash: Hash.Hash,
  since: bigint,
) {
  const [log] = yield* answered(
    getLogs({ address: entryPoint.address, topics: [RAN, hash], fromBlock: since }),
  );
  return log?.transactionHash ?? undefined;
});

/** An outcome as `Tx.wait` reads it. */
const settled = (
  { revert }: SmartAccount,
  transaction: Hash.Hash,
  { success, data, logs }: Outcome,
): Tx.Handle.Status => {
  const hashes = [transaction];
  if (success) return { _tag: "included", hashes, logs };
  const said = data === undefined ? {} : { data, ...revert?.(data) };
  return { _tag: "reverted", hashes, logs, ...said };
};

export const statusOf: (
  account: SmartAccount,
  lanes: Lanes,
  hash: Hash.Hash,
) => Effect.Effect<Tx.Handle.Status, AbiError | Error, Bundler | Transport> = Effect.fnUntraced(
  function* (account, lanes, hash) {
    if (lanes.dropped(hash)) return dropped;
    const flight = lanes.flight(hash);
    const known = yield* ask(answered(getUserOperationReceipt(hash)));
    const transaction =
      known?.receipt.transactionHash ??
      (flight && (yield* lookedFor(account, lanes, hash, flight)));
    if (transaction === undefined) return pending;
    if (transaction === "dropped") {
      lanes.settled(hash, true);
      return dropped;
    }
    const receipt = yield* answered(getTransactionReceipt(transaction));
    if (receipt === null) return pending;
    const outcome = outcomeOf(receipt.logs, account.entryPoint.address, hash);
    if (outcome === undefined) {
      return yield* new AbiError({
        message: `The bundler says the operation ${hash} is in the transaction ${transaction}, and the entry point logged nothing of it there`,
      });
    }
    lanes.settled(hash);
    return settled(account, transaction, outcome);
  },
);

/**
 * An operation the bundler has no receipt of. A bundler may take a moment to see a block, or
 * forget: the node decides. "dropped" is said at the second look, since two answers of a node can
 * come from two machines, of which one is a block behind.
 */
const lookedFor = Effect.fnUntraced(function* (
  account: SmartAccount,
  lanes: Lanes,
  hash: Hash.Hash,
  flight: Flight,
) {
  const next = yield* lanes.expected(flight.lane);
  if (next <= flight.nonce) {
    flight.missing = false;
    return undefined;
  }
  const transaction = yield* found(account, hash, flight.since);
  if (transaction !== undefined) return transaction;
  if (flight.missing) return "dropped" as const;
  flight.missing = true;
  return undefined;
});
