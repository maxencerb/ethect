// Effect alone: the request of `get-balance` written with `HttpClient` and a `Schema` decode.
// What ethect adds on top of Effect is a program's size minus this one.
import { Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { ACCOUNT, URL } from "../constants.ts";

const Response = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.Number,
  result: Schema.String,
});

const program = Effect.gen(function* () {
  const client = yield* HttpClient.HttpClient;
  const request = HttpClientRequest.post(URL).pipe(
    HttpClientRequest.bodyJsonUnsafe({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_getBalance",
      params: [ACCOUNT, "latest"],
    }),
  );
  const response = yield* client.execute(request);
  const body = yield* HttpClientResponse.schemaBodyJson(Response)(response);
  return BigInt(body.result);
});

void program.pipe(Effect.provide(FetchHttpClient.layer), Effect.runPromise).then(console.log);
