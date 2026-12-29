import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { ManagedRuntime } from "effect";
import type { Plugin } from "vite";
import * as Server from "./server.ts";

const folder = fileURLToPath(new URL(".", import.meta.url));

/**
 * `vp dev` with the wallets that are not in the browser, on the chain of `devnet()`, and their two
 * pages: `/stand-ins/safe.html` has the app in a frame, and `/stand-ins/popup.html` is the window of
 * Coinbase Wallet. A build has none of it.
 */
export const standIns = (): Plugin => {
  let stop = () => {};
  return {
    name: "stand-ins",
    apply: (_, { command, isPreview, mode }) =>
      (command === "serve" && !isPreview) || mode === "test",
    config: async ({ define, server }, { mode }) => {
      if (mode === "test") return; // each test has its own: see `browser.ts`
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
    configureServer: (server) => {
      server.httpServer?.on("close", () => stop());
      server.middlewares.use("/stand-ins", async (request, response, next) => {
        const { pathname: page } = new URL(request.url!, "http://localhost");
        if (page !== "/safe.html" && page !== "/popup.html") return next();
        const html = await readFile(`${folder}${page}`, "utf8");
        const here = html.replace('src="./', `src="/@fs${folder}`); // the folder is not in the app
        response.setHeader("content-type", "text/html");
        response.end(await server.transformIndexHtml(`/stand-ins${page}`, here));
      });
    },
    transformIndexHtml: () => [
      {
        tag: "script",
        attrs: { type: "module", src: `/@fs${folder}scan.ts` },
        injectTo: "body",
      },
    ],
  };
};
