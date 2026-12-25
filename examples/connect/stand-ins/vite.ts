import { fileURLToPath } from "node:url";
import { ManagedRuntime } from "effect";
import type { Plugin } from "vite";
import * as Server from "./server.ts";

const scan = fileURLToPath(new URL("scan.ts", import.meta.url));

/** `vp dev` with the wallets that are not in the browser, on the chain of `devnet()`. A build has none. */
export const standIns = (): Plugin => {
  let stop = () => {};
  return {
    name: "stand-ins",
    apply: (_, { command, mode }) => command === "serve" || mode === "test",
    config: async ({ define, server }, { mode }) => {
      if (mode === "test") return; // each test has its own: see `test/app.ts`
      const url = define?.["import.meta.env.VITE_RPC_URL"]; // from `devnet()`
      const runtime = ManagedRuntime.make(Server.layer(JSON.parse(url)));
      stop = () => void runtime.dispose();
      const target = await runtime.runPromise(Server.address);
      const { relay } = await runtime.runPromise(Server.StandIns);
      const rewrite = (path: string) => path.replace(/^\/__stand-ins(\/relay)?/, "");
      const proxy = {
        "/__stand-ins/relay": { target: relay, ws: true, rewrite },
        "/__stand-ins": { target, ws: true, rewrite },
      };
      return { server: { ...server, proxy } };
    },
    configureServer: (server) => void server.httpServer?.on("close", () => stop()),
    transformIndexHtml: () => [
      { tag: "script", attrs: { type: "module", src: `/@fs${scan}` }, injectTo: "body" },
    ],
  };
};
