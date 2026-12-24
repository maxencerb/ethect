import { Effect, Option, Schedule, Schema } from "effect";
import { Address, type Call, RpcError, Signer, TransportError, Tx } from "@ethect/core";
import type { Receipt } from "@ethect/core/rpc";
import { errors } from "./contracts.ts";

/** One transaction that an account was asked to sign, in the words the page shows. */
const Attempt = Schema.Struct({
  id: Schema.String,
  account: Address.schema,
  doing: Schema.String,
  done: Schema.String,
  /** What the wallet answered. Without it, nobody knows whether something was sent. */
  pending: Schema.optionalKey(Tx.pendingSchema),
});
export type Attempt = typeof Attempt.Type;

const Text = Schema.fromJsonString(Schema.toCodecJson(Attempt));

// One entry for each attempt: two tabs do not write over each other.
const PREFIX = "attempt:";
export const isAttempt = (key: string | null) => key?.startsWith(PREFIX) ?? false;

/** Kept from before the wallet is asked until the outcome is known, for a reload and other tabs. */
export const keep = (attempt: Attempt) =>
  localStorage.setItem(PREFIX + attempt.id, Schema.encodeSync(Text)(attempt));

export const forget = ({ id }: Attempt) => localStorage.removeItem(PREFIX + id);

/** What is left of what an account was asked. */
export const attemptsOf = (account: Address.Address) =>
  Object.keys(localStorage)
    .filter(isAttempt)
    .flatMap((key) => Option.toArray(Schema.decodeUnknownOption(Text)(localStorage.getItem(key))))
    .filter((attempt) => attempt.account === account);

/** What an action says as it goes. `sending`: the wallet is asked. `pending`: it answered. */
export type Progress =
  | { readonly status: "checking" }
  | { readonly status: "sending"; readonly doing: string; readonly done: string }
  | { readonly status: "pending"; readonly doing: string; readonly pending: Tx.Pending };
export type Tell = (progress: Progress) => void;

/** Another wallet than the one that took the batch: it cannot say, and the batch may be mined. */
export const isUnknown = (error: unknown) => {
  if (!(error instanceof Signer.Error)) return false;
  if (error.reason === "UnknownBatch") return true;
  // Until a wallet that never heard of batches gives `UnknownBatch` too: it refuses the method.
  return (
    error.cause instanceof RpcError.RpcError &&
    /^(MethodNotFound|MethodNotSupported|UnsupportedMethod)$/.test(error.cause.reason._tag)
  );
};

/** Failures that do not say whether a transaction counts: the user looks in their wallet. */
export const isOpen = (error: unknown) => {
  if (error instanceof Tx.Dropped) return error.replacedBy === undefined;
  if (!(error instanceof Signer.Error)) return error instanceof TransportError.TransportError;
  // A wallet that refuses says so. One that is gone, or says nothing readable, may have sent it.
  const isSilent = error.reason === "Unknown" && !(error.cause instanceof RpcError.RpcError);
  return isSilent || error.reason === "Disconnected" || isUnknown(error);
};

/**
 * Waits for the outcome: in a block, reverted, or dropped. Any other failure says that nobody could
 * tell, so it asks again, but for a wallet that does not know the batch.
 */
export const settle = (pending: Tx.Pending) =>
  Tx.wait(pending, { errors }).pipe(
    Effect.retry({
      while: (error) => !Tx.isOutcome(error) && !isUnknown(error),
      schedule: Schedule.spaced("3 seconds"),
    }),
  );

/** A call the user has to sign, and what the page says of it. */
export interface Step<E> {
  readonly call: Call.Call<unknown, E>;
  readonly doing: string;
  readonly done: string;
}

/**
 * Signs the steps, each after the block of the one before, and gives the receipts of the last. A
 * wallet that batches is asked once: all of them go as one transaction.
 */
export const sign = <E>(steps: ReadonlyArray<Step<E>>, from: Address.Address, tell: Tell) => {
  const calls = steps.map(({ call }) => call);
  const send = (calls: ReadonlyArray<Call.Call<unknown, E>>, { doing, done }: Step<E>) =>
    Effect.gen(function* () {
      tell({ status: "sending", doing, done });
      const pending = yield* Tx.submit(calls, { from });
      tell({ status: "pending", doing, pending });
      const receipts = yield* settle(pending);
      tell({ status: "checking" });
      return receipts;
    });
  const oneByOne = Effect.gen(function* () {
    let receipts: ReadonlyArray<Receipt.Receipt> = [];
    for (const step of steps) receipts = yield* send([step.call], step);
    return receipts;
  });
  // What would fail fails here, before the user signs anything.
  return Tx.simulate(calls, { from }).pipe(
    Effect.andThen(send(calls, steps.at(-1)!)),
    // The wallet runs one call at a time, or its user declined the upgrade of their account.
    Effect.catchTag("TxUnsupported", () => oneByOne),
  );
};
