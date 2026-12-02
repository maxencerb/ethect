/**
 * Errors as Schemas: what an application declares as the failure of a query or of a command,
 * to send it over a wire or keep it in a log. This file imports the modules whose errors it
 * lists. Every class is declared in a file of the package it cannot import.
 */
import { AbiError, Revert, Signer, Transport, Tx } from "@ethect/core";
import { Ens } from "@ethect/core/ens";
import { Effect, Schema } from "effect";

// a failure, as a union of the classes it may be
export const ReadFailure = Schema.Union([
  Revert.Reason,
  Revert.Panic,
  Revert.Unknown,
  AbiError.AbiError,
  Transport.UnknownChain,
]);
export const SendFailure = Schema.Union([Signer.Rejected, Tx.Unsupported, Tx.Dropped]);
export const NameFailure = Schema.Union([Ens.Error]);

// one built, what it is written as, and the function that reads it back
export const refused = new Signer.Rejected({ message: "The user refused to sign" });
export const written = Schema.encodeUnknownSync(SendFailure)(refused);
export const readBack = Schema.decodeUnknownEffect(ReadFailure);
export const asText = Schema.fromJsonString(SendFailure);

// functions of one's own that keep their type parameter
export const orRefused = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Signer.Rejected, Transport.UnknownChain]);
export const orPanic = <const E extends Tx.Dropped | Tx.Unsupported>(error: E) =>
  Effect.fail(error).pipe(Effect.catch(() => Effect.fail(new Revert.Panic({ code: 0x01 }))));
export const encoderOf = <
  const Classes extends ReadonlyArray<typeof Revert.Panic | typeof Tx.Dropped>,
>(
  classes: Classes,
) => Schema.encodeUnknownEffect(Schema.Union(classes));
