import { Data, Effect, Schema } from "effect";
import { type Address, Connection, type Wallets } from "@ethect/core";
import { Siwe } from "@ethect/core/siwe";
import { Session } from "./shared.ts";

/** What the server refused, in its own words, or that it did not answer. */
export class ServerError extends Data.TaggedError("ServerError")<{
  readonly message: string;
  readonly status?: number;
}> {}

/** A request to the server. The browser adds the cookie of the session. */
const ask = <A, I>(
  answer: Schema.Codec<A, I>,
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: object,
) =>
  Effect.gen(function* () {
    const away = () =>
      new ServerError({ message: "The server does not answer. Try again in a moment" });
    const response = yield* Effect.tryPromise({
      try: () => fetch(`/api/${path}`, { method, ...(body && { body: JSON.stringify(body) }) }),
      catch: away,
    });
    const json = yield* Effect.tryPromise({ try: () => response.json(), catch: away });
    if (!response.ok) return yield* new ServerError({ ...json, status: response.status });
    return yield* Effect.mapError(Schema.decodeUnknownEffect(answer)(json), away);
  });

export const read = ask(Session, "GET", "session");
export const signOut = ask(Session, "DELETE", "session");

/** What the message says. The nonce is good once, and for ten minutes. */
const fields = Effect.map(
  ask(Schema.Struct({ nonce: Schema.String, chainId: Schema.Number }), "POST", "nonce"),
  (given) => ({
    ...given,
    domain: location.host,
    uri: location.origin,
    statement: "Sign in to keep a list of addresses.",
  }),
);

/** Connects a wallet and signs in: one prompt when the wallet can, two otherwise. */
export const connect = (wallet: Wallets.Wallet) =>
  Effect.gen(function* () {
    return yield* ask(Session, "POST", "session", yield* Siwe.connect(wallet, yield* fields));
  });

/** Signs in with the wallet that is connected already. */
export const signIn = Effect.gen(function* () {
  return yield* ask(Session, "POST", "session", yield* Siwe.signIn(yield* fields));
});

/**
 * The session of `account`, the one the wallet is on now. That of another account is closed. It is
 * read first: another tab may have signed in with `account` since.
 */
export const keepOnly = (account: Address.Address) =>
  Effect.gen(function* () {
    const open = yield* read;
    return open && open.address !== account ? yield* signOut : open;
  });

export const follow = (typed: string) =>
  ask(Session, "PUT", `following/${encodeURIComponent(typed.trim())}`);
export const unfollow = (address: Address.Address) =>
  ask(Session, "DELETE", `following/${address}`);

/** Signs out, and leaves the wallet too: the page shows the list of wallets again. */
export const leave = Effect.tap(signOut, () => Connection.disconnect);
