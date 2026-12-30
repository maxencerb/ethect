/**
 * The same check on a server: `POST /verify`. This page does not ask it.
 *
 * Give it nodes of your own: a public one counts what each address asks, and a
 * Cloudflare Worker shares its address with all the others. To sign people in,
 * a text has to be good only once: https://ethect.dev/guides/sign-in/
 *
 * The page says on which chain its account is. At the same address, a contract of
 * another chain can be somebody else's: take one chain only, or keep it beside.
 */
import { ByteSize, Effect, Schema } from "effect";
import {
  HttpIncomingMessage,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { Address, Hex } from "@ethect/core";
import { check } from "./check.ts";

/** What a page sends. The text is not in it: the server has its own. */
const Claim = Schema.Struct({
  address: Address.schema,
  chainId: Schema.Int,
  signature: Hex.schema,
});

export const verify = HttpServerRequest.schemaBodyJson(Claim).pipe(
  Effect.flatMap(check),
  Effect.flatMap((isGood) => HttpServerResponse.json({ isGood })),
  Effect.provideService(
    HttpIncomingMessage.MaxBodySize,
    ByteSize.kibibytes(16),
  ),
  // The log says which node did not answer, and why.
  Effect.catchTag(["TransportError", "RpcError"], (error) =>
    Effect.logError(error).pipe(
      Effect.as(HttpServerResponse.empty({ status: 503 })),
    ),
  ),
  Effect.catch(() => Effect.succeed(HttpServerResponse.empty({ status: 400 }))),
);
