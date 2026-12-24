/**
 * Signing in. The signer, the connection, the transport and the errors these are made of are of
 * modules this file does not import.
 */
import { Effect, type Layer } from "effect";
import { Recap, Siwe } from "@ethect/core/siwe";

export const nonce = Siwe.nonce;
export const inMemory = Siwe.noncesInMemory;
export const inStore = Siwe.noncesInKeyValueStore;
export const memory = Siwe.noncesInMemory();
export const stored = Siwe.noncesInKeyValueStore({ lifetime: "5 minutes" });
export const body = Siwe.signedSchema;
export const parts = { make: Siwe.make, parse: Siwe.parse, parseResult: Siwe.parseResult };
/** A page that says why a sign-in failed, with a failure of its own beside them. */
export const attempt = <E extends { readonly message: string }>(
  signIn: Effect.Effect<Siwe.Signed, Siwe.Failure | E>,
) => Effect.mapError(signIn, ({ message }) => message);
export const sides = { signIn: Siwe.signIn, connect: Siwe.connect, verify: Siwe.verify };

/** A site: its own fields, and the sides of a sign-in made with them. */
export const site = <const Own extends Omit<Siwe.Fields, "address" | "nonce">>(own: Own) => ({
  own,
  signIn: (nonce: string) => Siwe.signIn({ ...own, nonce }),
  connect: (wallet: Parameters<typeof Siwe.connect>[0], nonce: string) =>
    Siwe.connect(wallet, { ...own, nonce }),
  verify: (signed: Siwe.Signed, expected: Siwe.Expected) => Siwe.verify(signed, expected),
  /** Verified, then opened as a session by the program. */
  open: <A, E, R>(
    signed: Siwe.Signed,
    session: (message: Siwe.Message) => Effect.Effect<A, E, R>,
  ) => Effect.flatMap(Siwe.verify(signed, { domain: own.domain }), session),
});
export const example = site({
  domain: "app.example.com",
  uri: "https://app.example.com",
  chainId: 1,
});

/** A server on nonces of its own. */
export const server = <E, R>(nonces: Layer.Layer<Siwe.Nonces, E, R>) =>
  Effect.provide(Siwe.nonce, nonces);

export const recap = {
  encode: Recap.encode,
  decode: Recap.decode,
  of: Recap.of,
  fields: Recap.fields,
  statement: Recap.statement,
  merge: Recap.merge,
};
export const granting = <const Granted extends Recap.Recap>(granted: Granted) => ({
  granted,
  fields: Recap.fields(granted, { statement: "Sign in to Example." }),
  said: Recap.statement(granted),
  twice: Recap.merge(granted, granted),
});
