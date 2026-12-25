/** Sign in with Ethereum, as an application has it: one file in the browser, one on the server. */
import {
  Address,
  Connection,
  Signer,
  Transport,
  type Hex,
  type RpcError,
  type TransportError,
  type Wallets,
} from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Recap, Siwe } from "@ethect/core/siwe";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { expectType, type Same } from "./assert.js";

declare const user: Address.Address;
declare const wallet: Wallets.Wallet;
declare const signed: Siwe.Signed;

type Refusals = Siwe.Malformed | Siwe.Refused | Siwe.NoncesError;
type Node = RpcError.RpcError | TransportError.TransportError;

// --- the browser: a signer, and four fields -------------------------------------------------
const fields = { domain: "app.example.com", uri: "https://app.example.com", chainId: 1 };
export const signIn = Siwe.signIn({ ...fields, nonce: "32891756" });
expectType<
  Same<
    typeof signIn,
    Effect.Effect<Siwe.Signed, Siwe.Malformed | Signer.Rejected | Signer.Error, Signer.Signer>
  >
>();
expectType<Same<typeof signIn, ReturnType<typeof Siwe.signIn>>>();
Siwe.signIn({ ...fields, nonce: "32891756" }, { timeout: "2 minutes" });
// @ts-expect-error a number in a text is no duration
Siwe.signIn({ ...fields, nonce: "32891756" }, { timeout: "120" });
export const connect = Siwe.connect(wallet, { ...fields, nonce: "32891756" });
expectType<
  Same<
    typeof connect,
    Effect.Effect<
      Siwe.Signed,
      Siwe.Malformed | Signer.Rejected | Signer.Error,
      Connection.Connection
    >
  >
>();
expectType<Same<Siwe.Failure, Effect.Error<typeof signIn>>>();
expectType<Same<Siwe.Failure, Effect.Error<typeof connect>>>();
// @ts-expect-error a sign-in holds the nonce the server gave
Siwe.signIn(fields);
// @ts-expect-error and the site it is for
Siwe.signIn({ uri: "https://app.example.com", chainId: 1, nonce: "32891756" });
// @ts-expect-error the wallet says which account it is
Siwe.connect(wallet, { ...fields, nonce: "32891756", address: user });

// --- the server -----------------------------------------------------------------------------
expectType<Same<typeof Siwe.nonce, Effect.Effect<string, Siwe.NoncesError, Siwe.Nonces>>>();
export const verified = Siwe.verify(signed, { domain: "app.example.com" });
expectType<
  Same<
    typeof verified,
    Effect.Effect<Siwe.Message, Refusals | Node, Siwe.Nonces | Transport.Transport>
  >
>();
// @ts-expect-error a check says which site it is for
Siwe.verify(signed, {});
// @ts-expect-error a check says which site it is for
Siwe.verify(signed);
// @ts-expect-error a setting that may be missing is no rule
Siwe.verify(signed, { domain: "app.example.com" as string | undefined });
declare const accountOf: (cookie: string) => Address.Address | undefined;
// @ts-expect-error a session that may be over is no account
Siwe.verify(signed, { domain: "app.example.com", address: accountOf("session=1") });
export const confirmed = Siwe.verify(signed, {
  domain: "app.example.com",
  address: user,
  statement: "Delete the project X.",
});

// Nonces are kept somewhere, or the program does not compile.
const Node = Transport.layer(mainnet.pipe(Transport.publicNode)).pipe(
  Layer.provide(FetchHttpClient.layer),
);
// @ts-expect-error nothing keeps the nonces
export const forgetful: Promise<Siwe.Message> = Effect.runPromise(Effect.provide(verified, Node));
export const kept: Promise<Siwe.Message> = Effect.runPromise(
  Effect.provide(verified, Layer.merge(Node, Siwe.Nonces.memory())),
);
expectType<Same<ReturnType<typeof Siwe.Nonces.memory>, Layer.Layer<Siwe.Nonces>>>();

/** What a server shares with others, as a service of its own. */
export const Shared = Layer.succeed(Siwe.Nonces)({
  keep: () => Effect.void,
  take: () => Effect.succeed(true),
});

// Every refusal says which rule failed.
export const status = verified.pipe(
  Effect.as(200),
  Effect.catchTags({
    SiweRefused: ({ reason }) => Effect.succeed(reason._tag === "Nonce" ? 409 : 401),
    SiweMalformed: ({ field }) => Effect.succeed(field === "message" ? 400 : 422),
    SiweNoncesError: () => Effect.succeed(503),
  }),
);
expectType<Same<typeof status, Effect.Effect<number, Node, Siwe.Nonces | Transport.Transport>>>();

export const body = Schema.decodeUnknownEffect(Siwe.Signed)({});
expectType<Same<Effect.Success<typeof body>, Siwe.Signed>>();
expectType<Same<Siwe.Signed["signature"], Hex.Hex>>();

// --- the message ----------------------------------------------------------------------------
export const message = Siwe.make({
  ...fields,
  address: Address.zero,
  nonce: "32891756",
  issuedAt: DateTime.makeUnsafe("2026-01-31T12:00:00Z"),
});
expectType<Same<typeof message, Effect.Effect<Siwe.Message, Siwe.Malformed>>>();
expectType<Same<Siwe.Message["issuedAt"], DateTime.Utc>>();
expectType<Same<Siwe.Message["expirationTime"], DateTime.Utc | undefined>>();
// a message that was read is fields to make another with
export const again = Effect.flatMap(message, Siwe.make);
// @ts-expect-error a message is of an account
Siwe.make({ ...fields, nonce: "32891756" });

// --- what a sign-in grants ------------------------------------------------------------------
const files = { att: { "https://api.example.com": { "files/read": [{}] } } };
export const granting = Effect.gen(function* () {
  const grant = yield* Recap.fields(files, { statement: "Sign in to Example." });
  return yield* Siwe.signIn({ ...fields, nonce: "32891756", ...grant });
});
export const granted = Effect.flatMap(message, Recap.of);
expectType<
  Same<typeof granted, Effect.Effect<Option.Option<Recap.Recap>, Siwe.Malformed | Recap.Error>>
>();
// @ts-expect-error a restriction is JSON
Recap.encode({ att: { "https://api.example.com": { "files/read": [{ max: 1n }] } } });
