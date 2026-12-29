import { fileURLToPath } from "node:url";
import { Effect, type Layer, ManagedRuntime, Scope } from "effect";
import type { Plugin } from "vite";
import { AnvilNode } from "@ethect/core/testing";
import * as Devnet from "./devnet.ts";
import * as Wallets from "./wallets.ts";

const page = fileURLToPath(new URL("page.ts", import.meta.url));

/**
 * `vp dev` with a chain: starts anvil with the contracts of the examples, gives its URL to the app
 * as `VITE_RPC_URL`, and puts two test wallets in the page. A build has none of it.
 *
 * `contracts` adds those of the app. With `MAINNET_RPC_URL` in the environment, the chain is a fork
 * of mainnet, which has the real ones. `beside` starts a second chain, `VITE_BESIDE_RPC_URL`.
 */
export const devnet = <E = never>(
  options: Pick<Devnet.Options<E>, "contracts"> & Wallets.Options = {},
): Plugin => {
  let runtime: ManagedRuntime.ManagedRuntime<
    Layer.Success<ReturnType<typeof Devnet.layer>>,
    unknown
  >;
  let wallets: Wallets.Made;
  let testing = false;
  return {
    name: "devnet",
    apply: (_, { command, isPreview, mode }) =>
      (command === "serve" && !isPreview) || mode === "test",
    config: async (_, { mode }) => {
      testing = mode === "test"; // each test starts a chain of its own: see `browser.ts`
      if (testing) return;
      const fork = process.env["MAINNET_RPC_URL"] || undefined;
      runtime = ManagedRuntime.make(Devnet.layer({ ...options, blockTime: 2, fork }));
      const node = await runtime.runPromise(AnvilNode.AnvilNode);
      wallets = await runtime.runPromise(
        Wallets.make(options).pipe(Effect.provideService(Scope.Scope, runtime.scope)),
      );
      return {
        define: {
          "import.meta.env.VITE_RPC_URL": JSON.stringify(node.httpUrl),
          "import.meta.env.VITE_BESIDE_RPC_URL": JSON.stringify(wallets.besideUrl),
        },
      };
    },
    configureServer: async (server) => {
      if (testing) return;
      server.middlewares.use(
        "/__wallets",
        (request, response) => void Wallets.handler(wallets)(request, response),
      );
      server.httpServer?.on("close", () => void runtime.dispose());
    },
    transformIndexHtml: () => [
      { tag: "script", attrs: { type: "module", src: `/@fs${page}` }, injectTo: "head-prepend" },
    ],
  };
};
