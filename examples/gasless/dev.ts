import { Effect, type Layer, ManagedRuntime, Scope } from "effect";
import type { Plugin } from "vite";
import { Address, Tx } from "@ethect/core";
import { AnvilNode } from "@ethect/core/testing";
import { Addresses, Devnet } from "@ethect/examples-devnet";
import { gasless } from "./contracts/deploy.ts";
import { server } from "./dev/server.ts";

const chain = () => Devnet.layer({ contracts: gasless, blockTime: 2 });

/** In the page, in development alone: somebody who sends the person their first USDC. */
const friend = `
  const button = document.createElement("button");
  button.textContent = "A friend sends me 100 USDC";
  button.style.cssText = "display: block; margin: 2rem auto";
  button.onclick = () => {
    const { owner } = JSON.parse(localStorage.getItem("device") ?? "{}");
    if (owner) void fetch("/dev/friend/" + owner.address, { method: "POST" });
    else alert("Create an account first");
  };
  document.documentElement.append(button); // below the page: it hides nothing`;

/** `vp dev` with a chain, the server of the app and a gas service. It keeps nothing when it stops. */
export const local = (): Plugin => {
  let runtime: ManagedRuntime.ManagedRuntime<Layer.Success<ReturnType<typeof chain>>, unknown>;
  let testing = false;
  return {
    name: "local",
    apply: (_, { command, isPreview }) => command === "serve" && !isPreview,
    config: async (_, { mode }) => {
      testing = mode === "test"; // each test starts its own: see `test/app.ts`
      if (testing) return;
      runtime = ManagedRuntime.make(chain());
      const node = await runtime.runPromise(AnvilNode.AnvilNode);
      const api = await runtime.runPromise(
        Effect.provideService(server({ perDay: 5 }), Scope.Scope, runtime.scope),
      );
      return {
        define: { "import.meta.env.VITE_RPC_URL": JSON.stringify(node.httpUrl) },
        server: { proxy: { "/api": api } },
      };
    },
    configureServer: (vite) => {
      if (testing) return;
      vite.middlewares.use("/dev/friend", (request, response, next) => {
        const to = Address.makeUnsafe(request.url!.slice(1));
        runtime
          .runPromise(Tx.send(Devnet.Dollar(Addresses.USDC).mint(to, 100n * Devnet.DOLLAR)))
          .then(() => response.end(), next);
      });
      vite.httpServer?.on("close", () => void runtime.dispose());
    },
    transformIndexHtml: () =>
      testing
        ? []
        : [{ tag: "script", attrs: { type: "module" }, children: friend, injectTo: "body" }],
  };
};
