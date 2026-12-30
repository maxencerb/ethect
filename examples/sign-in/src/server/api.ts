import { ByteSize, Data, Effect, Layer, Schema } from "effect";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { Address } from "@ethect/core";
import { Siwe } from "@ethect/core/siwe";
import { Session } from "../shared.ts";
import { DAY, Store } from "./Store.ts";

/** What the visitor cannot do, in words. `FromOurPage` answers with it. */
class Refused extends Data.TaggedError("Refused")<{
  readonly status: number;
  readonly message: string;
}> {}
const refuse = (status: number, message: string) => new Refused({ status, message });

/** What each route of a session answers: who is signed in, and what they follow. */
const answer = (address?: Address.Address) =>
  Effect.gen(function* () {
    const { following } = yield* Store;
    const session = address ? { address, following: yield* following(address) } : null;
    return yield* HttpServerResponse.schemaJson(Session)(session);
  });

/**
 * The routes, for the page at `site`: an address of your settings, never one of a request.
 * `chainId` is the chain this server reads.
 */
export const Api = (site: URL, chainId: number) => {
  // Over https, no other subdomain can set a cookie of this name.
  const https = site.protocol === "https:"; // not on http://localhost
  const name = https ? "__Host-session" : "session";
  // No script reads it, and what another site asks in the background goes without it.
  const cookie = { httpOnly: true, sameSite: "lax", secure: https, path: "/" } as const;

  /** The id in the cookie, which the browser sends by itself and no script can read. */
  const id = Effect.map(HttpServerRequest.HttpServerRequest, ({ cookies }) => cookies[name] ?? "");
  const visitor = Effect.gen(function* () {
    const { accountOf } = yield* Store;
    return yield* accountOf(yield* id);
  });

  /**
   * Changes the list of who is signed in. The path says for whom: two windows share one cookie, and
   * one of them may still show the account before.
   */
  const following = (change: "follow" | "unfollow") =>
    Effect.gen(function* () {
      const store = yield* Store;
      const account = (yield* visitor) ?? (yield* refuse(401, "You are signed out. Sign in again"));
      const path = Schema.Struct({ account: Address.schema, address: Address.schema });
      const asked = yield* Effect.mapError(HttpRouter.schemaPathParams(path), () =>
        refuse(400, "This is not an address. Check that you copied all of it"),
      );
      if (asked.account !== account) {
        return yield* refuse(409, "You are signed in with another account now");
      }
      yield* store[change](account, asked.address);
      return yield* answer(account);
    });

  // Each one is a row for ten minutes, and anybody can ask: online, limit how often a visitor does,
  // here and at `signIn`, with `HttpMiddleware.rateLimit`.
  const nonce = Effect.gen(function* () {
    // A contract account is asked on the chain this server reads: the page signs for that one.
    // The id is not read from the node: a key signs in while the node is away.
    return yield* HttpServerResponse.json({ nonce: yield* Siwe.nonce, chainId });
  });

  const signIn = Effect.gen(function* () {
    const store = yield* Store;
    const signed = yield* HttpServerRequest.schemaBodyJson(Siwe.Signed);
    // The domain is what says that the message is for this site. Its `uri` and, for an account that
    // is a key, its `chainId` can be anything: nothing here reads them.
    const { address } = yield* Siwe.verify(signed, { domain: site.host });
    yield* store.close(yield* id); // the session of the account before
    return yield* HttpServerResponse.setCookie(
      yield* answer(address),
      name,
      yield* store.open(address),
      { ...cookie, maxAge: DAY },
    );
  }).pipe(
    Effect.catchTags({
      SiweRefused: ({ reason, message }) =>
        refuse(401, reason._tag === "Nonce" ? "That took too long. Sign in again" : message),
      SiweMalformed: ({ message }) => refuse(400, message),
      SchemaError: () => refuse(400, "This is no signed message"),
      HttpServerError: ({ reason }) =>
        reason._tag === "RequestParseError" && reason.reason === "BodyTooLarge"
          ? refuse(413, "This signature is too long")
          : refuse(400, "This is no JSON"),
    }),
  );

  const signOut = Effect.gen(function* () {
    const { close } = yield* Store;
    yield* close(yield* id);
    return HttpServerResponse.expireCookieUnsafe(yield* answer(), name, cookie);
  });

  // Another site cannot sign its visitor in here, nor act for who is signed in.
  const FromOurPage = HttpRouter.middleware<{ handles: Refused }>()(
    (route) =>
      Effect.gen(function* () {
        const { method, headers } = yield* HttpServerRequest.HttpServerRequest;
        if (method !== "GET" && headers["origin"] !== site.origin) {
          return yield* refuse(403, `This server is for ${site.origin}`);
        }
        return yield* route;
      }).pipe(
        Effect.catchTag("Refused", ({ status, message }) =>
          HttpServerResponse.json({ message }, { status }),
        ),
        // Another site could show the page under its own, and have the user click through.
        Effect.map(
          HttpServerResponse.setHeader("content-security-policy", "frame-ancestors 'none'"),
        ),
        // The longest body: the signature of a wallet of many owners, 32 kB in hexadecimal.
        Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.kilobytes(150)),
      ),
    { global: true },
  );

  return Layer.mergeAll(
    HttpRouter.add("POST", "/api/nonce", nonce),
    HttpRouter.add("GET", "/api/session", Effect.flatMap(visitor, answer)),
    HttpRouter.add("POST", "/api/session", signIn),
    HttpRouter.add("DELETE", "/api/session", signOut),
    HttpRouter.add("PUT", "/api/following/:account/:address", following("follow")),
    HttpRouter.add("DELETE", "/api/following/:account/:address", following("unfollow")),
    FromOurPage,
  );
};
