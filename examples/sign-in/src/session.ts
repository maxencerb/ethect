import { Data, Effect, Schema } from "effect";
import { type Address, Connection, type Wallets } from "@ethect/core";
import { Siwe } from "@ethect/core/siwe";
import { Session } from "./shared.ts";

/** What the server refused, in its own words, or that it did not answer. */
export class ServerError extends Data.TaggedError("ServerError")<{
  readonly message: string;
  readonly status?: number;
}> {}

const away = () =>
  new ServerError({ message: "The server does not answer. Try again in a moment" });

/** A request to the server. The browser adds the cookie of the session. */
const ask = <A, I>(
  answer: Schema.Codec<A, I>,
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: object,
) =>
  Effect.gen(function* () {
    const { response, json } = yield* Effect.tryPromise({
      // The signal: who cancels a sign-in gets no cookie from an answer that comes later.
      try: async (signal) => {
        const init = { method, signal, ...(body && { body: JSON.stringify(body) }) };
        const response = await fetch(`/api/${path}`, init);
        return { response, json: await response.json() };
      },
      catch: away,
    });
    if (!response.ok) return yield* new ServerError({ ...json, status: response.status });
    return yield* Effect.mapError(Schema.decodeUnknownEffect(answer)(json), away);
  }).pipe(Effect.timeoutOrElse({ duration: "10 seconds", orElse: () => Effect.fail(away()) }));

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

/** Changes the list of `account`: the one on screen, which the server compares with the session. */
export const follow = (account: Address.Address, typed: string) =>
  ask(Session, "PUT", `following/${account}/${encodeURIComponent(typed.trim())}`);
export const unfollow = (account: Address.Address, address: Address.Address) =>
  ask(Session, "DELETE", `following/${account}/${address}`);

/** Signs out, and leaves the wallet too: the page shows the list of wallets again. */
export const leave = Effect.tap(signOut, () => Connection.disconnect);
