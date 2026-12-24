import { ByteSize, Data, Effect, Layer, Schema } from "effect";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerRespondable,
  HttpServerResponse,
} from "effect/http";
import { Address } from "@ethect/core";
import { Siwe } from "@ethect/core/siwe";
import { Session } from "../shared.ts";
import { DAY, Store } from "./Store.ts";

/** What the visitor cannot do, in words. The router answers with it. */
class Refused extends Data.TaggedError("Refused")<{
  readonly status: number;
  readonly message: string;
}> {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.json({ message: this.message }, { status: this.status });
  }
}
const refuse = (status: number, message: string) => new Refused({ status, message });

/** What each route of a session answers: who is signed in, and what they follow. */
const answer = (address?: Address.Address) =>
  Effect.gen(function* () {
    const { following } = yield* Store;
    const session = address ? { address, following: yield* following(address) } : null;
    return yield* HttpServerResponse.schemaJson(Session)(session);
  });

/** The id in the cookie, which the browser sends by itself and no script can read. */
const cookie = Effect.map(
  HttpServerRequest.HttpServerRequest,
  ({ cookies }) => cookies["session"] ?? "",
);
const visitor = Effect.gen(function* () {
  const { accountOf } = yield* Store;
  return yield* accountOf(yield* cookie);
});

/** A route for who is signed in, about the address in its path. */
const following = (change: "follow" | "unfollow") =>
  Effect.gen(function* () {
    const store = yield* Store;
    const account = (yield* visitor) ?? (yield* refuse(401, "You are signed out. Sign in again"));
    const params = HttpRouter.schemaPathParams(Schema.Struct({ address: Address.schema }));
    const { address } = yield* Effect.mapError(params, () =>
      refuse(400, "This is not an address. Check that you copied all of it"),
    );
    yield* store[change](account, address);
    return yield* answer(account);
  });

/**
 * The routes, for the page at `site`: an address of your settings, never one of a request.
 * `chainId` is the chain this server reads.
 */
export const Api = (site: URL, chainId: number) => {
  const nonce = Effect.gen(function* () {
    // A contract account is asked on the chain this server reads: the page signs for that one.
    // The id is not read from the node: a key signs in while the node is away.
    return yield* HttpServerResponse.json({ nonce: yield* Siwe.nonce, chainId });
  });

  const signIn = Effect.gen(function* () {
    const store = yield* Store;
    const signed = yield* HttpServerRequest.schemaBodyJson(Siwe.signedSchema);
    const { address } = yield* Siwe.verify(signed, { domain: site.host });
    yield* store.close(yield* cookie);
    const id = yield* store.open(address);
    return yield* HttpServerResponse.setCookie(yield* answer(address), "session", id, {
      httpOnly: true,
      sameSite: "lax",
      secure: site.protocol === "https:", // not on http://localhost
      path: "/",
      maxAge: DAY,
    });
  }).pipe(
    Effect.catchTags({
      SiweRefused: ({ reason, message }) =>
        refuse(401, reason === "Nonce" ? "That took too long. Sign in again" : message),
      SiweMalformed: ({ message }) => refuse(400, message),
      SchemaError: () => refuse(400, "This is no signed message"),
    }),
  );

  const signOut = Effect.gen(function* () {
    const { close } = yield* Store;
    yield* close(yield* cookie);
    return HttpServerResponse.expireCookieUnsafe(yield* answer(), "session", { path: "/" });
  });

  // Another site cannot sign its visitor in here, nor act for who is signed in.
  const FromOurPage = HttpRouter.middleware(
    (route) =>
      Effect.gen(function* () {
        const { method, headers } = yield* HttpServerRequest.HttpServerRequest;
        if (method !== "GET" && headers["origin"] !== site.origin) {
          return yield* refuse(403, `This server is for ${site.origin}`);
        }
        return yield* route;
      }).pipe(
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
    HttpRouter.add("PUT", "/api/following/:address", following("follow")),
    HttpRouter.add("DELETE", "/api/following/:address", following("unfollow")),
    FromOurPage,
  );
};
