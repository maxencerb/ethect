import { Effect, Schema } from "effect";
import { HttpBody, HttpClient, HttpClientResponse } from "effect/http";
import type { sign } from "./sign.ts";

const Answer = Schema.Struct({ isGood: Schema.Boolean });

/** Asks the server whether this account signed the text. */
export const check = Effect.fnUntraced(function* (
  signed: Effect.Success<typeof sign>,
) {
  const response = yield* HttpClient.post("/verify", {
    body: HttpBody.jsonUnsafe(signed),
  });
  const ok = yield* HttpClientResponse.filterStatusOk(response);
  const { isGood } = yield* HttpClientResponse.schemaBodyJson(Answer)(ok);
  return isGood;
});
