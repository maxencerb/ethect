import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { dirname } from "node:path";
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node";
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient, HttpRouter, HttpStaticServer } from "effect/http";
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Api } from "./api.ts";
import { Store } from "./Store.ts";

/** The page that `vp build` made, and its API, on one port. */
const Main = Effect.gen(function* () {
  const site = yield* Config.URL("SITE_URL"); // as the user sees it: https://app.example.com
  const rpc = yield* Config.Redacted("RPC_URL");
  const database = yield* Config.String("DATABASE").pipe(Config.withDefault("data/sign-in.db"));
  const port = yield* Config.Port("PORT").pipe(Config.withDefault(3000));
  mkdirSync(dirname(database), { recursive: true, mode: 0o700 }); // for this user alone
  return HttpRouter.serve(
    Layer.merge(Api(site, mainnet.id), HttpStaticServer.layer({ root: "dist" })),
  ).pipe(
    Layer.provide(Store.layer(database)),
    Layer.provide(Transport.layer(mainnet.pipe(Transport.http(rpc)))),
    Layer.provide(NodeHttpServer.layer(createServer, { port })),
  );
}).pipe(Layer.unwrap, Layer.provide(FetchHttpClient.layer));

NodeRuntime.runMain(Layer.launch(Main));
