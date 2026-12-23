/** A program of sign-ins alone: it imports `@ethect/core/siwe`, and never `@ethect/core`. */
import { Recap, Siwe } from "@ethect/core/siwe";
import { Effect } from "effect";

type Fields = Parameters<typeof Siwe.signIn>[0];
type Wallet = Parameters<typeof Siwe.connect>[0];

export const nonce = Siwe.nonce;
export const nonces = Siwe.noncesInMemory();
export const stored = Siwe.noncesInKeyValueStore();
export const signIn = (fields: Fields) => Siwe.signIn(fields);
export const connect = (wallet: Wallet, fields: Fields) => Siwe.connect(wallet, fields);
export const verify = (signed: Siwe.Signed) => Siwe.verify(signed, { domain: "app.example.com" });
export const granted = (signed: Siwe.Signed) =>
  Effect.flatMap(Siwe.verify(signed, { domain: "app.example.com" }), Recap.of);
