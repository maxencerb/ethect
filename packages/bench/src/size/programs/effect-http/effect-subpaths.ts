// The Effect-alone request with every module imported from its own path: what esbuild keeps
// of Effect when no namespace object is made.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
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
