import { NodeHttpServer } from "@effect/platform-node";
import { Effect, Layer, ManagedRuntime, Scope } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";
import type { Plugin } from "vite";
import { Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Api } from "./src/server/api.ts";
import { Store } from "./src/server/Store.ts";

/**
 * `vp dev` with the API of the app, over the local chain. It keeps nothing when it stops. Only for
 * development: `src/server/main.ts` is what a server runs.
 */
export const api = (): Plugin => ({
  name: "api",
  apply: "serve",
  configureServer: (vite) => {
    const url = vite.config.define?.["import.meta.env.VITE_RPC_URL"]; // from `devnet()`
    const runtime = ManagedRuntime.make(
      Layer.merge(
        Store.layer(":memory:"),
        Transport.layer(
          anvil.pipe(Transport.http(url ? JSON.parse(url) : "http://127.0.0.1:8545")),
        ),
      ).pipe(Layer.provide(FetchHttpClient.layer)),
    );
    vite.httpServer?.on("close", () => void runtime.dispose());
    const start = () =>
      runtime.runPromise(
        // The routes as one function of Node's request and response, which is what Vite calls.
        Effect.flatMap(
          HttpRouter.toHttpEffect(Api(new URL(vite.resolvedUrls!.local[0]!), anvil.id)),
          (app) => NodeHttpServer.makeHandler(app, { scope: runtime.scope }),
        ).pipe(Effect.provideService(Scope.Scope, runtime.scope)),
      );
    let handler: ReturnType<typeof start> | undefined; // made once the page has its URL
    vite.middlewares.use((request, response, next) => {
      if (!request.url!.startsWith("/api/")) return next();
      (handler ??= start()).then((handle) => handle(request, response), next);
    });
  },
});
