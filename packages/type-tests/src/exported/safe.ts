/**
 * An app in a Safe. What it fails with, the list its wallet is in and the states of a
 * transaction are of modules this file does not import.
 */
import { SafeApp } from "@ethect/core/safe";
import { Effect, Stream } from "effect";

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
export const isOutside = (error: SafeApp.Error) => error.reason === "Outside";
export const outside = new SafeApp.Error({ reason: "Outside", message: "In no Safe" });

// functions of one's own that keep their type parameter
export const whenInside = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  Effect.catchTag(Effect.andThen(SafeApp.info, program), "SafeAppError", (error) =>
    Effect.fail(error),
  );
