import { ByteSize, Effect, Option, Schema, Stream } from "effect";
import {
  HttpIncomingMessage,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { Address, Hex, Signature, Transport } from "@ethect/core";
import { TEXT } from "./sign.ts";

/** What the page sends. The text is not in it: the server has its own. */
const Claim = Schema.Struct({ address: Address.schema, signature: Hex.schema });

const isYes = Option.contains(true);

/**
 * Whether the account signed the text. The signature of a key says so by
 * itself. A smart account and a Safe are asked, on every network of the page
 * at once: the first yes is enough. With none, a network that did not answer
 * may be theirs.
 */
const isSigned = Effect.fnUntraced(function* (claim: typeof Claim.Type) {
  const { all } = yield* Transport.Chains;
  const answers = yield* Stream.fromIterable(all).pipe(
    Stream.mapEffect(
      (chain) =>
        Signature.verifyMessage({ ...claim, message: TEXT }).pipe(
          Transport.on(chain),
          Effect.option,
        ),
      { concurrency: "unbounded", unordered: true },
    ),
    Stream.takeUntil(isYes),
    Stream.runCollect,
  );
  if (answers.some(isYes)) return true;
  return answers.every(Option.isSome)
    ? false
    : yield* Effect.fail("NoAnswer" as const);
});

/**
 * The server: `POST /verify`. It keeps nothing, and asks no node that the
 * request names.
 */
export const verify = HttpServerRequest.schemaBodyJson(Claim).pipe(
  Effect.flatMap(isSigned),
  Effect.flatMap((isGood) => HttpServerResponse.json({ isGood })),
  Effect.provideService(
    HttpIncomingMessage.MaxBodySize,
    ByteSize.kibibytes(16),
  ),
  Effect.catch((error) =>
    Effect.succeed(
      HttpServerResponse.empty({ status: error === "NoAnswer" ? 503 : 400 }),
    ),
  ),
);
