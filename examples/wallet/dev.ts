import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { NodeHttpServer } from "@effect/platform-node";
import { Effect, Layer, ManagedRuntime, Scope } from "effect";
import { HttpRouter } from "effect/http";
import { createServer, type InlineConfig, type Plugin } from "vite";
import { AnvilNode } from "@ethect/core/testing";
import { RelayServer } from "@ethect/walletconnect/server";
import { Devnet } from "@ethect/examples-devnet";

/** The relay that carries what the app and the wallet say. Gives its address. */
export const relay = (options: RelayServer.Options = {}, port = 0) =>
  Effect.gen(function* () {
    const server = createHttpServer();
    yield* Layer.build(
      HttpRouter.serve(RelayServer.layer(options), { disableListenLog: true }).pipe(
        Layer.provide(NodeHttpServer.layer(() => server, { port, host: "127.0.0.1" })),
      ),
    );
    return `ws://localhost:${(server.address() as AddressInfo).port}`;
  });

/** The app, on a port of its own: to a browser it is another site, with a storage of its own. */
export const shop = {
  root: fileURLToPath(new URL("shop", import.meta.url)),
  cacheDir: fileURLToPath(new URL("node_modules/.vite-shop", import.meta.url)),
  configFile: false,
} satisfies InlineConfig;

/** `vp dev` with all the wallet needs: a chain, the relay, and an app to connect. */
export const stage = (): Plugin => {
  const runtime = ManagedRuntime.make(Devnet.layer({ blockTime: 2 }));
  let define: Record<string, string> | undefined;
  return {
    name: "stage",
    apply: (_, { command, isPreview }) => command === "serve" && !isPreview,
    config: async (_, { mode }) => {
      if (mode === "test") return; // a test has its own: see `test/support.ts`
      const { httpUrl } = await runtime.runPromise(AnvilNode.AnvilNode);
      const url = await Effect.runPromise(
        Effect.provideService(relay(), Scope.Scope, runtime.scope),
      );
      define = {
        "import.meta.env.VITE_RPC_URL": JSON.stringify(httpUrl),
        "import.meta.env.VITE_RELAY_URL": JSON.stringify(url),
      };
      return { define };
    },
    configureServer: async (server) => {
      if (define === undefined) return;
      const app = await createServer({ ...shop, define, server: { port: 5174 } });
      await app.listen();
      server.httpServer?.on("listening", () =>
        server.config.logger.info(`\n  An app to connect:  ${app.resolvedUrls!.local[0]}\n`),
      );
      server.httpServer?.on("close", () => {
        void app.close();
        void runtime.dispose();
      });
    },
  };
};
