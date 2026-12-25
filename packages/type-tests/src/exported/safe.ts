/**
 * An app in a Safe, and a Safe as the signer of a program. What they fail with, the list a wallet
 * is in, the states of a transaction and the functions of the contract are of modules this file
 * does not import.
 */
import { Safe, SafeApp, SafeQueue } from "@ethect/core/safe";
import { Effect, Layer, Redacted, Stream } from "effect";

export const layer = SafeApp.layer();
export const trusting = SafeApp.layer({ origins: ["https://safe.example"], timeout: "3 seconds" });
export const wallets = SafeApp.wallets;
export const info = SafeApp.info;
export const euros = SafeApp.balances({ currency: "EUR" });
export const signed = SafeApp.signedMessage("Sign in to Example");
export const lookups = {
  status: SafeApp.status,
  changes: SafeApp.changes,
  signedTypedData: SafeApp.signedTypedData,
};
export const missing = (pending: Parameters<typeof SafeApp.status>[0]) =>
  Effect.map(SafeApp.status(pending), ({ confirmedBy, required }) => required - confirmedBy.length);
export const around = SafeApp.SafeApp.use((app) => Stream.runHead(app.changes));

// the class of a failure has one name, and a program that exports it needs no other
export const isOutside = (error: SafeApp.Error) => error.reason._tag === "Outside";
export const outside = new SafeApp.Error({ reason: { _tag: "Outside" }, message: "In no Safe" });

// functions of one's own that keep their type parameter
export const whenInside = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  Effect.catchTag(Effect.andThen(SafeApp.info, program), "SafeAppError", (error) =>
    Effect.fail(error),
  );

// --- a Safe as a signer, and its transactions by hand ---
export const queue = SafeQueue.hosted({ apiKey: Redacted.make("a key"), origin: { name: "App" } });
export const ownQueue = SafeQueue.at("/safe", { headers: { "x-app": "App" } });
export const inMemory = SafeQueue.memory;
export const inStore = SafeQueue.stored;
export const signerOf = (safe: Parameters<typeof Safe.signer>[0]) =>
  Safe.signer(safe).pipe(Layer.provide(queue));
export const proposing = Safe.proposer;
export const next = Safe.nextNonce;
export const contractOf = Safe.Contract;
export const reviewed = (safe: Parameters<typeof Safe.waiting>[0]) =>
  Effect.map(Safe.waiting(safe), (transactions) =>
    transactions.map((transaction) => Safe.describe(transaction)),
  );
export const approve = (transaction: Parameters<typeof Safe.sign>[0]) =>
  Effect.flatMap(Safe.sign(transaction), Safe.propose);
export const byHand = {
  prepare: Safe.prepare,
  describe: Safe.describe,
  execute: Safe.execute,
  submitted: Safe.submitted,
  changes: Safe.changes,
  typedData: Safe.typedData,
  pack: Safe.pack,
  toJson: Safe.toJson,
  fromJson: Safe.fromJson,
  predict: Safe.predict,
  deploy: Safe.deploy,
};
export const left = SafeQueue.SafeQueue.use((it) => Effect.succeed(it.waiting));
