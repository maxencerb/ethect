import { Effect, Schedule, Schema } from "effect";
import { type Address, RpcError, Signer, Tx } from "@ethect/core";
import { Vault, VaultBundles } from "./contracts.ts";

/** What was signed and may not be in a block yet, in the words the page shows. */
const Sent = Schema.Struct({
  doing: Schema.String,
  done: Schema.String,
  pending: Tx.pendingSchema,
});
export type Sent = typeof Sent.Type;

const Text = Schema.fromJsonString(Schema.toCodecJson(Sent));

// One per account: a batch is only known to the wallet of the account that sent it.
const key = (account: Address.Address) => `sent:${account}`;

/** Kept until its outcome is known, so that a reload or another tab finds it. */
export const keep = (sent: Sent) =>
  localStorage.setItem(key(sent.pending.from), Schema.encodeSync(Text)(sent));

export const forget = (account: Address.Address) => localStorage.removeItem(key(account));

/** What this account left. None when there is nothing, or what is no transaction. */
export const kept = (account: Address.Address) =>
  Schema.decodeUnknownOption(Text)(localStorage.getItem(key(account)));

/** Whether a key of the storage, as its `storage` event gives it, is the one of this account. */
export const isOf = (account: Address.Address, changed: string | null) => changed === key(account);

/**
 * Another wallet than the one that took the batch: it cannot say, and the batch may be mined. One
 * that never heard of batches says so in its own way.
 */
export const isUnknown = (error: unknown) => {
  if (!(error instanceof Signer.Error)) return false;
  if (error.reason === "UnknownBatch") return true;
  return (
    error.cause instanceof RpcError.RpcError &&
    /^(MethodNotFound|MethodNotSupported|UnsupportedMethod)$/.test(error.cause.reason._tag)
  );
};

/** What a deposit or a withdrawal may revert with: known here, so that a reload knows them too. */
const errors = [
  Vault.AllCapsReached,
  Vault.NotEnoughLiquidity,
  VaultBundles.DeadlinePassed,
  VaultBundles.SlippageExceeded,
];

/**
 * Waits for the outcome: in a block, reverted, or dropped. Any other failure says that nobody could
 * tell, so it asks again, but for a wallet that does not know the batch.
 */
export const settle = ({ pending }: Sent) =>
  Tx.wait(pending, { errors }).pipe(
    Effect.retry({
      while: (error) => !Tx.isOutcome(error) && !isUnknown(error),
      schedule: Schedule.spaced("3 seconds"),
    }),
    Effect.tap(() => Effect.sync(() => forget(pending.from))),
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (Tx.isOutcome(error)) forget(pending.from);
      }),
    ),
  );
