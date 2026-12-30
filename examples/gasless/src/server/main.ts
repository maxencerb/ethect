import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { dirname } from "node:path";
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node";
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient, HttpRouter, HttpStaticServer } from "effect/http";
import { Amount, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Api } from "./api.ts";
import { Gas } from "./gas.ts";
import { Store } from "./Store.ts";

/** The page that `vp build` made, and its API, on one port. */
const Main = Effect.gen(function* () {
  const rpc = yield* Config.Redacted("RPC_URL");
  const url = yield* Config.Redacted("GAS_SERVICE_URL");
  const sponsorshipPolicyId = yield* Config.String("GAS_POLICY");
  const database = yield* Config.String("DATABASE").pipe(Config.withDefault("data/gasless.db"));
  const port = yield* Config.Port("PORT").pipe(Config.withDefault(3000));
  mkdirSync(dirname(database), { recursive: true, mode: 0o700 }); // for this user alone
  const policy = { sponsorshipPolicyId };
  // In wei. What a stranger can make you pay in a day is `inAll`.
  const limits = { perDay: 10, most: Amount.ether / 50n, inAll: Amount.ether / 2n };
  return HttpRouter.serve(Layer.merge(Api, HttpStaticServer.layer({ root: "dist" }))).pipe(
    Layer.provide(Layer.succeed(Gas)({ url, policy, chainId: mainnet.id, ...limits })),
    Layer.provide(Store.layer(database)),
    Layer.provide(Transport.layer(mainnet.pipe(Transport.http(rpc, { timeout: "10 seconds" })))),
    Layer.provide(NodeHttpServer.layer(createServer, { port })),
  );
}).pipe(Layer.unwrap, Layer.provide(FetchHttpClient.layer));

NodeRuntime.runMain(Layer.launch(Main));
