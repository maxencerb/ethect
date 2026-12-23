import { readFile } from "node:fs/promises";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { Block } from "@ethect/core";
import { createServer as createVite } from "vite-plus";
import type { makeServer, Server } from "../src/server.tsx";
import type { Settings } from "../src/settings.ts";
import { startChains } from "./chains.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

const http = Effect.acquireRelease(
  Effect.callback<HttpServer>((resume) => {
    const server = createHttpServer();
    server.listen(0, "localhost", () => resume(Effect.succeed(server)));
  }),
  (server) =>
    Effect.sync(() => {
      server.close();
      server.closeAllConnections();
    }),
);

/** Vite, behind the server: its messages to the page go through the same port. */
const viteOn = (server: HttpServer) =>
  Effect.acquireRelease(
    Effect.promise(() =>
      createVite({ root, appType: "custom", server: { middlewareMode: true, hmr: { server } } }),
    ),
    (vite) => Effect.promise(() => vite.close()),
  );

/** Starts the chains, then the page over them, until the scope closes. Gives where both are. */
export const start = Effect.gen(function* () {
  const chains = yield* startChains.pipe(Effect.provideService(Block.Interval, "50 millis"));
  const settings: Settings = { chains, prices: "/api/prices" };
  const listening = yield* http;
  const vite = yield* viteOn(listening);

  // The server of the page, made again when its files change.
  let made: typeof makeServer | undefined;
  let server: Server | undefined;
  const answer = async (url: string) => {
    const { makeServer } = (await vite.ssrLoadModule("/src/server.tsx")) as {
      makeServer: typeof import("../src/server.tsx").makeServer;
    };
    if (made !== makeServer) {
      void server?.close();
      [made, server] = [makeServer, makeServer(settings)];
    }
    const { pathname, search } = new URL(url);
    const html = await readFile(`${root}index.html`, "utf8");
    return server!.respond(
      new Request(url),
      await vite.transformIndexHtml(pathname + search, html),
    );
  };

  listening.on("request", (request, response) => {
    vite.middlewares(request, response, () => {
      answer(`http://${request.headers.host}${request.url}`)
        .then(async (answered) => {
          response.writeHead(answered.status, Object.fromEntries(answered.headers));
          response.end(await answered.text());
        })
        .catch((error: unknown) => {
          response.writeHead(500).end(String(error));
        });
    });
  });
  yield* Effect.addFinalizer(() => Effect.promise(async () => server?.close()));
  return { page: `http://localhost:${(listening.address() as AddressInfo).port}/`, settings };
});
