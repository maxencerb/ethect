/** Signers alone: it imports the module `Signer` by its own path, and never `@ethect/core`. */
import * as Err from "@ethect/core/Err";
import * as Signer from "@ethect/core/Signer";
import { Schema } from "effect";

type Provider = Parameters<typeof Signer.wallet>[0];

export const connected = Signer.connected();
export const accounts = Signer.accounts;
export const signed = Signer.signMessage("hello");
export const walletOf = (provider: Provider) => Signer.wallet(provider);
export const either = <const Layers extends Parameters<typeof Signer.all>>(...layers: Layers) =>
  Signer.all(...layers);
// a refusal, as a Schema of one's own
export const Refused = Schema.Union([Err.schema(Signer.Rejected)]);
export const orRefused = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Err.schema(Signer.Rejected)]);
