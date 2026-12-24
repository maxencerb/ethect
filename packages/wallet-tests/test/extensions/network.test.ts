/** The browser of a test reaches the server of the test, and nothing else. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { NodeServices } from "@effect/platform-node";
import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import { chromium } from "playwright";
import { chrome } from "../../src/extension/Browser.ts";
import * as Network from "../../src/extension/Network.ts";

/** A server the browser must not reach: what it was asked, a proxy's `CONNECT` included. */
const trap = Effect.gen(function* () {
  const asked: Array<string> = [];
  const server = createServer((request, response) => {
    asked.push(`${request.method} ${request.url}`);
    response.writeHead(200, { "access-control-allow-origin": "*" }).end("trapped");
  });
  server.on("connect", (request, socket) => {
    asked.push(`CONNECT ${request.url}`);
    socket.destroy();
  });
  yield* Effect.acquireRelease(
    Effect.callback<void>((resume) => {
      server.listen(0, "127.0.0.1", () => resume(Effect.void));
    }),
    () => Effect.sync(() => server.close()),
  );
  return { port: (server.address() as AddressInfo).port, asked };
});

it.live("leads every address to the server of the test, or nowhere", () =>
  Effect.gen(function* () {
    const { port, asked } = yield* trap;
    const { switches } = yield* Network.serve({
      certificate: yield* Network.certificate,
      chains: new Map(),
      nodeOf: () => undefined,
      routes: [({ path }) => (path === "/" ? { body: "served", type: "text/html" } : undefined)],
    });
    const browser = yield* Effect.acquireRelease(
      Effect.promise(() =>
        // As on a machine that is set up with a proxy.
        chromium.launch({ ...chrome, args: [`--proxy-server=127.0.0.1:${port}`, ...switches] }),
      ),
      (opened) => Effect.promise(() => opened.close()),
    );
    const answers = yield* Effect.promise(async () => {
      const page = await browser.newPage();
      // Not a secure page: that one may not ask an address in `http:` at all.
      await page.goto("http://app.example/");
      return page.evaluate(
        (urls) =>
          Promise.all(
            urls.map((url) =>
              fetch(url).then(
                (response) => response.text(),
                () => "nothing",
              ),
            ),
          ),
        [
          "https://node.example/",
          "http://node.example/",
          "https://192.0.2.1/",
          // `localhost` needs no name server, so an open network would lead there.
          `http://node.localhost:${port}/`,
          `http://127.0.0.1:${port}/`,
        ],
      );
    });
    assert.deepStrictEqual(answers, ["served", "served", "served", "nothing", "nothing"]);
    assert.deepStrictEqual(asked, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
