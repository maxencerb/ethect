import { readFile } from "node:fs/promises";
import { Effect, Exit, Scope } from "effect";
import type { Plugin } from "vite";
import { fakePrices, startChains } from "./contracts/deploy.ts";
import type { Server } from "./src/server.tsx";

/**
 * `vp dev` answers with the pages of `src/server.tsx`, over local chains that start with the first
 * page. A build has none of it.
 */
export const pages = (): Plugin => ({
  name: "pages",
  apply: "serve",
  config: () => ({ appType: "custom" }),
  configureServer: (vite) => {
    const scope = Scope.makeUnsafe();
    vite.httpServer?.on("close", () => void Effect.runPromise(Scope.close(scope, Exit.void)));
    let chains: ReturnType<typeof start> | undefined;
    const start = () => Effect.runPromise(Effect.provideService(startChains, Scope.Scope, scope));

    const origin = () => vite.resolvedUrls!.local[0]!;

    // The server of the page, made again when its files change.
    let made: unknown;
    let server: Server | undefined;
    const answer = async (path: string) => {
      const settings = { chains: await (chains ??= start()), prices: `${origin()}prices` };
      if (path.startsWith("/prices")) return Response.json(fakePrices(settings.chains));
      const module = await vite.ssrLoadModule("/src/server.tsx");
      const { makeServer } = module as typeof import("./src/server.tsx");
      if (made !== makeServer) {
        void server?.close();
        made = makeServer;
        server = makeServer(settings);
      }
      const html = await readFile(new URL("index.html", import.meta.url), "utf8");
      return server!.respond(path, await vite.transformIndexHtml(path, html));
    };
    // After the files that Vite answers with.
    return () =>
      vite.middlewares.use((request, response, next) => {
        answer(request.originalUrl!).then(async (answered) => {
          response.writeHead(answered.status, Object.fromEntries(answered.headers));
          response.end(await answered.text());
        }, next);
      });
  },
});
