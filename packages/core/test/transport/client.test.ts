import { assert, describe, it } from "@effect/vitest";
import { gzipSync } from "node:zlib";
import { Deferred, Effect, Exit, Fiber, Layer, Redacted } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";
import { Socket } from "effect/socket";
import { Transport, TransportError } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { json, serve } from "../call/ccip/gateway.ts";
import { clients, until } from "../harness/clients.ts";
import { assertSealed, marker, observed, recorded, written } from "../harness/leaks.ts";
import * as MockFetch from "../harness/mockFetch.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { alone } from "../harness/transports.ts";

// What a transport asks a node with: the `HttpClient` and the `WebSocketConstructor` of Effect that
// a program gives. What holds with one client holds with any: see also `redirects.test.ts`.

const url = "https://node.test/rpc";

/** A node of this machine that answers every call. */
const node = serve(({ body }, response) =>
  json(response, MockHttp.result(JSON.parse(body), "0x1")),
);

describe.each(clients)("a node asked with %s", (_, client) => {
  const over = (url: string, options?: Transport.HttpOptions) =>
    Effect.provide(alone(Transport.http(url, options)).pipe(Layer.provide(client)));

  it.live("has the call as JSON, with the headers of the options and no trace of the program", () =>
    Effect.gen(function* () {
      const { host, requests } = yield* node;
      const chainId = yield* Eth.chainId().pipe(
        Effect.withSpan("a click"),
        over(`http://me:pass@${host}/rpc`, { headers: { "X-App": "wallet" } }),
      );
      assert.strictEqual(chainId, 1);
      const [{ body, headers, method, url } = assert.fail("nothing was asked")] = requests;
      assert.deepStrictEqual([method, url], ["POST", "/rpc"]);
      assert.deepStrictEqual(JSON.parse(body), {
        jsonrpc: "2.0",
        id: 0,
        method: "eth_chainId",
        params: [],
      });
      assert.deepInclude(headers, {
        authorization: `Basic ${btoa("me:pass")}`,
        "content-type": "application/json",
        "x-app": "wallet",
      });
      for (const trace of ["traceparent", "b3"]) assert.notProperty(headers, trace);
    }).pipe(Effect.scoped),
  );

  it.live("has the trace headers with traceHeaders alone: they name the span of the request", () =>
    Effect.gen(function* () {
      const { requests, url } = yield* node;
      const { spans } = yield* recorded(Eth.chainId().pipe(over(url, { traceHeaders: true })));
      const [, traceId, spanId] = String(requests[0]?.headers["traceparent"]).split("-");
      assert.include(spans, `spanId: '${spanId}'`);
      assert.include(spans, `traceId: '${traceId}'`);
      assert.include(requests[0]?.headers["b3"], spanId!);
    }).pipe(Effect.scoped),
  );

  it.live("is read up to maxAnswerBytes, whatever its headers say, and is left there", () =>
    Effect.gen(function* () {
      const closed = yield* Deferred.make<void>();
      const { url } = yield* serve(({ body, headers }, response) => {
        const { params, ...request } = JSON.parse(body);
        const [size] = params as readonly [string];
        const text = JSON.stringify(MockHttp.result(request, "x".repeat(Number(size))));
        if (size === "0") {
          // no end
          response.writeHead(200);
          const more = setInterval(() => response.write(" ".repeat(10_000)), 1);
          response.once("close", () => {
            clearInterval(more);
            Deferred.doneUnsafe(closed, Exit.void);
          });
        } else if (headers["accept-encoding"]?.includes("gzip")) {
          // ten thousand characters are fifty bytes
          response.writeHead(200, { "content-encoding": "gzip" });
          response.end(gzipSync(text));
        } else response.end(text);
      });
      const asked = (size: number, maxAnswerBytes?: number) =>
        Transport.Transport.use(({ request }) => request("test_size", [String(size)])).pipe(
          Effect.map((answer) => (answer as string).length),
          over(url, maxAnswerBytes === undefined ? {} : { maxAnswerBytes }),
        );
      assert.strictEqual(yield* asked(1000, 2000), 1000);
      assert.strictEqual(yield* asked(20_000_000), 20_000_000);
      assert.strictEqual(yield* asked(10_000, Infinity), 10_000);
      // a setting that is missing, read as a number
      assert.strictEqual(yield* asked(10_000, Number(undefined)), 10_000);
      for (const size of [10_000, 0]) {
        const error = yield* Effect.flip(asked(size, 2000));
        assert.instanceOf(error, TransportError.TransportError);
        assert.deepStrictEqual(error.reason, { _tag: "MalformedResponse", body: undefined });
        assert.include(error.message, "more than 2000 bytes");
      }
      // the server is told that nobody reads any more
      yield* Deferred.await(closed);
    }).pipe(Effect.scoped),
  );

  it.live("may have read the answer before, to log it: its text is the one it has", () =>
    Effect.gen(function* () {
      const said: Array<string> = [];
      const logging = Layer.effect(HttpClient.HttpClient)(
        Effect.map(
          HttpClient.HttpClient,
          HttpClient.tap(({ text }) => Effect.map(text, (text) => void said.push(text))),
        ),
      ).pipe(Layer.provide(client));
      const asked = (url: string) =>
        Eth.chainId().pipe(
          Effect.provide(alone(Transport.http(url)).pipe(Layer.provide(logging))),
          Effect.timeout("4 seconds"),
        );
      assert.strictEqual(yield* asked((yield* node).url), 1);
      assert.strictEqual(JSON.parse(said[0]!).result, "0x1");
      // one that is empty is still told as such
      const empty = yield* serve((_, response) => void response.writeHead(200).end());
      const error = yield* Effect.flip(asked(empty.url));
      assert.strictEqual(error.message, "The answer is empty, and not JSON-RPC");
    }).pipe(Effect.scoped),
  );

  it.live("has one span for a request, which does not hold the URL", () =>
    Effect.gen(function* () {
      const { url } = yield* node;
      const asked = Eth.chainId().pipe(over(`${url}/${marker}`));
      const { spans } = yield* recorded(asked);
      assert.notInclude(spans, marker);
      assert.lengthOf(spans.match(/name: 'POST'/g) ?? [], 1);
      // the one of the client holds the URL, and is named by its own word
      assert.notInclude(spans, "http.client");
      const untraced = Effect.provideService(asked, HttpClient.TracerDisabledWhen, () => true);
      assert.notInclude((yield* recorded(untraced)).spans, "name: 'POST'");
    }).pipe(Effect.scoped),
  );

  it.live("is out of reach: the system says why, and nothing holds the URL", () =>
    Effect.gen(function* () {
      // a port where nothing listens any more
      const { host } = yield* Effect.scoped(node);
      const seen = yield* observed(Eth.chainId()).pipe(over(`http://${host}/${marker}`));
      assertSealed(seen);
      assert.strictEqual(
        seen.error.message,
        `The HTTP request to ${host} failed: connect ECONNREFUSED ${host}`,
      );
    }),
  );

  const stopping = [
    ["before it answers", () => {}],
    ["in the middle of its answer", (response) => response.writeHead(200).write('{"jsonrpc":')],
  ] satisfies ReadonlyArray<readonly [string, (response: Parameters<typeof json>[0]) => unknown]>;

  it.live.each(stopping)("is let go when nobody waits any more: %s", ([, begin]) =>
    Effect.gen(function* () {
      let [begun, closed] = [false, false];
      const slow = yield* serve((_, response) => {
        response.on("close", () => (closed = true));
        begin(response);
        begun = true;
      });
      const asking = yield* Effect.forkChild(Eth.chainId().pipe(over(slow.url)));
      yield* until(() => begun);
      // what was written has the time to be read
      yield* Effect.sleep(20);
      assert.isFalse(closed);
      yield* Fiber.interrupt(asking);
      yield* until(() => closed);
    }).pipe(Effect.scoped),
  );
});

describe("the client of a program", () => {
  it.effect("is asked as the program made it: what it adds to a request is sent", () =>
    Effect.gen(function* () {
      const asked: Array<MockFetch.Asked> = [];
      const server = MockFetch.make((request) => {
        asked.push(request);
        return Effect.succeed(MockHttp.json(MockHttp.result(JSON.parse(request.body), "0x1")));
      });
      const proxied = Layer.effect(HttpClient.HttpClient)(
        Effect.map(
          HttpClient.HttpClient,
          HttpClient.mapRequest(HttpClientRequest.setHeader("x-proxy", "a")),
        ),
      ).pipe(Layer.provide(server));
      yield* Eth.chainId().pipe(
        Effect.provide(alone(Transport.http(url)).pipe(Layer.provide(proxied))),
      );
      assert.deepInclude(asked[0]!.headers, { "x-proxy": "a" });
    }),
  );

  const options = {
    credentials: "include",
    method: "GET",
    headers: { "x-other": "1", "content-type": "text/plain" },
  } as const satisfies RequestInit;
  const init = Layer.succeed(FetchHttpClient.RequestInit)(options);
  const transport = alone(Transport.http(url));

  it.effect.each([
    [
      "around a call",
      transport.pipe(Layer.provide(FetchHttpClient.layer)),
      Effect.provideService(FetchHttpClient.RequestInit, options),
    ],
    ["beside the client", transport.pipe(Layer.provide([FetchHttpClient.layer, init])), undefined],
    [
      "to the layer of the client",
      transport.pipe(Layer.provide(FetchHttpClient.layer.pipe(Layer.provide(init)))),
      undefined,
    ],
  ] as const)("has the RequestInit given %s, and what is of the request before it", (given) =>
    Effect.gen(function* () {
      const [, layer, around = <A, E, R>(call: Effect.Effect<A, E, R>) => call] = given;
      const inits: Array<RequestInit | undefined> = [];
      const noted: typeof fetch = (_, init) => {
        inits.push(init);
        return Promise.resolve(
          MockHttp.json(MockHttp.result(JSON.parse(init?.body as string), "0x1")),
        );
      };
      yield* around(Eth.chainId()).pipe(
        Effect.provide(layer),
        Effect.provideService(FetchHttpClient.Fetch, noted),
      );
      const [sent] = inits;
      assert.deepInclude(sent, { credentials: "include", method: "POST", redirect: "manual" });
      assert.deepStrictEqual(Object.fromEntries(new Headers(sent!.headers)), {
        "content-type": "application/json",
        "x-other": "1",
      });
    }),
  );

  it.effect("fails with what it says, without the URL", () =>
    Effect.gen(function* () {
      const failing = HttpClient.make((request) =>
        Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              request,
              cause: new Error(`connect ECONNREFUSED ${request.url}`),
            }),
          }),
        ),
      );
      const seen = yield* observed(Eth.chainId()).pipe(
        Effect.provide(
          alone(Transport.http(`https://node.test/${marker}`)).pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient)(failing)),
          ),
        ),
      );
      assertSealed(seen);
      assert.strictEqual(
        seen.error.message,
        "The HTTP request to node.test failed: connect ECONNREFUSED node.test",
      );
    }),
  );

  const reverted = (body: any) =>
    MockHttp.json(MockHttp.error(body, 3, "execution reverted: too late", "0x"), 500);
  const strict = [
    ["a revert", reverted, "ExecutionReverted", "execution reverted: too late"],
    [
      "the rate of the node",
      () => new Response("slow down", { status: 429 }),
      "HttpStatus",
      "node.test answered with HTTP status 429: slow down",
    ],
    [
      "a redirect",
      () => new Response(null, { status: 307, headers: { location: "https://other.test/" } }),
      "HttpStatus",
      "node.test redirects to other.test, and is not followed: give the URL it leads to",
    ],
  ] as const;

  it.effect.each(strict)(
    "keeps the answers of 2xx alone, and what the node said is said: %s",
    (it) =>
      Effect.gen(function* () {
        const [, answer, reason, message] = it;
        const server = MockHttp.make((body) => Effect.sync(() => answer(body)));
        const filtering = Layer.effect(HttpClient.HttpClient)(
          Effect.map(HttpClient.HttpClient, HttpClient.filterStatusOk),
        ).pipe(Layer.provide(server.layer));
        const error = yield* Effect.flip(Eth.blockNumber()).pipe(
          Effect.provide(alone(Transport.http(url)).pipe(Layer.provide(filtering))),
        );
        assert.strictEqual(error.message, message);
        assert.strictEqual((error as Transport.Error).reason._tag, reason);
      }),
  );

  it.effect("fails with an answer it cannot read, without the URL", () =>
    Effect.gen(function* () {
      // a client that gives an answer whose body breaks, with the URL in what it says
      const breaking = HttpClient.make((request) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response(
              new ReadableStream({
                pull: (stream) => stream.error(new Error(`${request.url} hung up`)),
              }),
            ),
          ),
        ),
      );
      const seen = yield* observed(Eth.chainId()).pipe(
        Effect.provide(
          alone(Transport.http(`https://node.test/${marker}`)).pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient)(breaking)),
          ),
        ),
      );
      assertSealed(seen);
      assert.include(seen.error.message, "The HTTP request to node.test failed: ");
      assert.include(written(seen.error), "hung up");
    }),
  );
});

describe("the answer to a request", () => {
  const answered = (answer: (id: number) => object, status = 200) => {
    const server = MockHttp.make(({ id }) =>
      Effect.succeed(MockHttp.json({ jsonrpc: "2.0", ...answer(id) }, status)),
    );
    return Eth.chainId().pipe(
      Effect.provide(alone(Transport.http(url)).pipe(Layer.provide(server.layer))),
    );
  };

  it.effect("has its id, as a number or as a text", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* answered((id) => ({ id, result: "0x1" })), 1);
      assert.strictEqual(yield* answered((id) => ({ id: String(id), result: "0x1" })), 1);
    }),
  );

  it.effect.each([
    ["another id", { id: 7 }],
    ["the id of another request, as a text", { id: "7" }],
    ["a null id", { id: null }],
  ] as const)("a result with %s is not the answer", ([, given]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(answered(() => ({ ...given, result: "0x1" })));
      assert.isTrue(error._tag === "TransportError" && error.reason._tag === "MalformedResponse");
      assert.include(error.message, "The answer is to another request: its id is not 0");
    }),
  );

  it.effect("one with no id at all is no JSON-RPC", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(answered(() => ({ result: "0x1" })));
      assert.include(error.message, "The answer is not valid JSON-RPC");
    }),
  );

  it.effect("under an error status, it is the status that is said", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(answered(() => ({ id: 7, result: "0x1" }), 502));
      assert.deepInclude(error, {
        message: 'node.test answered with HTTP status 502: {"jsonrpc":"2.0","id":7,"result":"0x1"}',
      });
    }),
  );
});

describe("an answer that is none", () => {
  const failed = (answer: () => Response | Error) => {
    const server = MockFetch.make(() => {
      const given = answer();
      return given instanceof Error ? Effect.fail(given) : Effect.succeed(given);
    });
    return Eth.chainId().pipe(
      Effect.flip,
      Effect.map(({ message }) => message),
      Effect.provide(alone(Transport.http(url)).pipe(Layer.provide(server))),
    );
  };
  const page = "<!DOCTYPE html>\n<html><head><meta charset='utf-8'><title>Just a moment...</title>";

  it.effect.each([
    [
      "a web page, by its title",
      () => new Response(page),
      'The answer is not valid JSON-RPC: a web page, "Just a moment..."',
    ],
    [
      "a web page under an error status",
      () => new Response(page, { status: 403 }),
      'node.test answered with HTTP status 403: a web page, "Just a moment..."',
    ],
    [
      "a web page whose title is far from its start",
      () => new Response(`<html>${" ".repeat(1024)}<title>Hello</title>`, { status: 502 }),
      "node.test answered with HTTP status 502: <html>",
    ],
    [
      "what the server says of its refusal",
      () => new Response('{"error":"invalid api key"}', { status: 401 }),
      'node.test answered with HTTP status 401: {"error":"invalid api key"}',
    ],
    [
      "a request that a browser says nothing of",
      () => new TypeError("Failed to fetch"),
      "The HTTP request to node.test failed: Failed to fetch (a page is told no more: the console of the browser says whether the node was out of reach, or CORS keeps this site from it)",
    ],
    [
      "https:// to a server that speaks http://",
      () =>
        new TypeError("fetch failed", {
          cause: new Error(
            "C0D9:error:0A00010B:SSL routines:tls_validate_record_header:wrong version number:../deps/tlsany_meth.c:78:\n",
          ),
        }),
      "The HTTP request to node.test failed: the server does not speak TLS there: its URL may start with http://, or ws://",
    ],
  ] as const)("%s", ([, answer, message]) =>
    Effect.gen(function* () {
      assert.strictEqual(yield* failed(answer), message);
    }),
  );

  it.effect("holds the thread no longer than it takes to read, whatever is in it", () =>
    Effect.gen(function* () {
      const body = `<${"<title".repeat(660)}${"a".repeat(3_000_000)}`;
      const before = process.threadCpuUsage().user;
      yield* failed(() => new Response(body, { status: 502 }));
      // more than a second and a half, when the title is looked for in all of it
      assert.isBelow((process.threadCpuUsage().user - before) / 1000, 500);
    }),
  );

  it.effect("nor when it is an error of many texts, which the URL is looked for in", () =>
    Effect.gen(function* () {
      const url = Redacted.make("https://node.test/v2/a-key-that-is-long?token=another-long-key");
      const data = Array.from({ length: 200_000 }, (_, index) => `${index}`);
      const layer = MockHttp.make((body) =>
        Effect.succeed(MockHttp.json(MockHttp.error(body, -32000, "No", data))),
      ).layer;
      const before = process.threadCpuUsage().user;
      yield* Effect.flip(Eth.chainId()).pipe(
        Effect.provide(alone(Transport.http(url)).pipe(Layer.provide(layer))),
      );
      // two seconds, when what is looked for is written again for each of them
      assert.isBelow((process.threadCpuUsage().user - before) / 1000, 700);
    }),
  );
});

describe("the constructor of a WebSocket", () => {
  /** A `WebSocket` that opens at once, and answers every call with `chainId`. */
  const socketSaying = (chainId: string) =>
    class extends EventTarget {
      readyState = 1;
      send(text: string) {
        const data = JSON.stringify(MockHttp.result(JSON.parse(text), chainId));
        this.dispatchEvent(new MessageEvent("message", { data }));
      }
      close() {}
    } as unknown as typeof WebSocket;

  it.effect("is the one given, with the URL it opens", () =>
    Effect.gen(function* () {
      const opened: Array<string> = [];
      const Mine = socketSaying("0x2");
      const given = Layer.succeed(Socket.WebSocketConstructor)((url) => {
        opened.push(url);
        return new Mine(url);
      });
      const over = alone(Transport.webSocket("ws://node.test")).pipe(Layer.provide(given));
      assert.strictEqual(yield* Eth.chainId().pipe(Effect.provide(over)), 2);
      assert.deepStrictEqual(opened, ["ws://node.test"]);
    }),
  );

  it.effect("is the one of each part of a program, over one layer kept in a constant", () =>
    Effect.gen(function* () {
      const kept = alone(Transport.webSocket("ws://node.test"));
      const asked = (chainId: string) => {
        const Mine = socketSaying(chainId);
        const given = Layer.succeed(Socket.WebSocketConstructor)((url) => new Mine(url));
        return Eth.chainId().pipe(Effect.provide(kept.pipe(Layer.provide(given))));
      };
      assert.deepStrictEqual([yield* asked("0x1"), yield* asked("0x2")], [1, 2]);
    }),
  );
});
