import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { json, serve } from "../call/ccip/gateway.ts";
import { observed, written } from "../harness/leaks.ts";
import * as MockFetch from "../harness/mockFetch.ts";
import { alone } from "../harness/transports.ts";

// A node that sends the request elsewhere. What it was asked may be a signed transaction, and
// nobody chose the server that it names.

const raw = "0x02f8";
const hash = `0x${"ab".repeat(32)}`;

/** A server that takes a transaction, and one that sends to it with `status`. */
const moved = (status: number) =>
  Effect.gen(function* () {
    const other = yield* serve((_, response) =>
      json(response, { jsonrpc: "2.0", id: 0, result: hash }),
    );
    const node = yield* serve(
      ({ url }, response) =>
        void response
          .writeHead(status, { location: `${other.url}${url}?token=of-the-other` })
          .end(`<a href="${other.url}${url}?token=of-the-other">Moved</a>`),
    );
    return { node, other };
  });

const sending = Transport.Transport.use(({ request }) => request("eth_sendRawTransaction", [raw]));

/** The answer of a page: it is told that there was a redirect, and nothing of it. */
const opaque = () =>
  Object.defineProperties(new Response(null), {
    status: { value: 0 },
    type: { value: "opaqueredirect" },
  });

/** What a call fails with when a server that nobody listens to answers with `answer`. */
const failed = (url: Transport.Url, answer: () => Response) =>
  Eth.chainId().pipe(
    observed,
    Effect.provide(
      alone(Transport.http(url)).pipe(Layer.provide(MockFetch.make(() => Effect.sync(answer)))),
    ),
  );

const to = (location: string) => () =>
  new Response("Moved", { status: 301, headers: { location } });

describe("a node that redirects", () => {
  it.live.each([301, 302, 307, 308])("is not followed, and names the other host: %s", (status) =>
    Effect.gen(function* () {
      const { node, other } = yield* moved(status);
      const error = yield* sending.pipe(
        Effect.flip,
        Effect.provide(alone(Transport.http(`${node.url}/v2`))),
      );
      assert.deepInclude(error, {
        message: `${node.host} redirects to ${other.host}, and is not followed: give the URL it leads to`,
        // it took the request, and may be the one that passes it on: nobody says that it was not sent
        reason: { _tag: "HttpStatus", status, body: "" },
      });
      assert.notInclude(written(error), "of-the-other");
      assert.lengthOf(node.requests, 1);
      assert.lengthOf(other.requests, 0);
    }).pipe(Effect.scoped),
  );

  it.live("is followed when RequestInit says so", () =>
    Effect.gen(function* () {
      const { node, other } = yield* moved(307);
      const sent = yield* sending.pipe(
        Effect.provide(alone(Transport.http(`${node.url}/v2`))),
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "follow" }),
      );
      assert.strictEqual(sent, hash);
      assert.include(other.requests[0]!.body, raw);
    }).pipe(Effect.scoped),
  );

  it.effect("fails its span too", () =>
    Effect.gen(function* () {
      const { spans } = yield* failed("https://node.test", to("https://other.test/"));
      assert.include(spans, "redirects to other.test");
    }),
  );

  it.effect.each([
    ["in a page, which is not told where to", opaque, "node.test redirects, and is not followed: "],
    ["to nowhere", () => new Response(null, { status: 302 }), "node.test redirects, and is not"],
    ["to what is no URL", to("http://["), "node.test redirects, and is not followed: "],
    [
      "to its own https",
      to("https://node.test/v2"),
      "node.test redirects to another of its URLs, ",
    ],
    ["to a path", to("/v2/"), "node.test redirects to another of its URLs, "],
  ] as const)("%s", ([, answer, message]) =>
    Effect.gen(function* () {
      const { error } = yield* failed("http://node.test/v2", answer);
      assert.include(error.message, message);
    }),
  );

  it.live("says the same to a client that does not follow", () =>
    Effect.gen(function* () {
      const { node, other } = yield* moved(302);
      const error = yield* sending.pipe(
        Effect.flip,
        Effect.provide(alone(Transport.httpClient(node.url))),
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      );
      assert.include(error.message, `${node.host} redirects to ${other.host}, `);
      assert.notInclude(written(error), "of-the-other");
    }).pipe(Effect.scoped),
  );

  it.effect("of a secret URL does not name the other: it may have the key", () =>
    Effect.gen(function* () {
      const url = Redacted.make("https://my-key.node.test/v2");
      const { error } = yield* failed(url, to("https://my-key.other.test/v2"));
      assert.include(error.message, "<redacted> redirects, and is not followed: ");
    }),
  );
});
