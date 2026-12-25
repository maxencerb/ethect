import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { FetchHttpClient, HttpClient, HttpClientError, HttpClientRequest } from "effect/http";
import { Socket } from "effect/socket";
import { TestClock } from "effect/testing";
import { Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { assertSealed, marker, observed, recorded } from "../harness/leaks.ts";
import * as MockFetch from "../harness/mockFetch.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { alone } from "../harness/transports.ts";

// What a transport asks a node with: the `fetch` and the `WebSocket` of the platform, or what a
// program gives in their place.

afterEach(() => void vi.unstubAllGlobals());

const url = "https://node.test/rpc";

/** A `fetch` that answers every call with `chainId`. */
const saying =
  (chainId: string): typeof fetch =>
  (_, init) =>
    Promise.resolve(MockHttp.json(MockHttp.result(JSON.parse(init?.body as string), chainId)));

describe("the fetch of a request", () => {
  it.effect("is the one of the platform, as it is when the request is made", () =>
    Effect.gen(function* () {
      const transport = yield* Transport.Transport;
      const asked = () => transport.request("eth_chainId", []);
      vi.stubGlobal("fetch", saying("0x1"));
      assert.strictEqual(yield* asked(), "0x1");
      // replaced after the transport was made, as a tool that traces a page does
      vi.stubGlobal("fetch", saying("0x2"));
      assert.strictEqual(yield* asked(), "0x2");
    }).pipe(Effect.provide(alone(Transport.http(url)))),
  );

  it.effect("is the one given to the layer, and before it the one around the call", () =>
    Effect.gen(function* () {
      vi.stubGlobal("fetch", () => Promise.reject(new Error("the platform is not asked")));
      const given = Layer.succeed(FetchHttpClient.Fetch)(saying("0x1"));
      const { asLayer, around } = yield* Effect.all({
        asLayer: Eth.chainId(),
        around: Eth.chainId().pipe(Effect.provideService(FetchHttpClient.Fetch, saying("0x2"))),
      }).pipe(Effect.provide(alone(Transport.http(url)).pipe(Layer.provide(given))));
      assert.deepStrictEqual([asLayer, around], [1, 2]);
    }),
  );

  it.effect("has the options of RequestInit, and those of the request before them", () =>
    Effect.gen(function* () {
      const inits: Array<RequestInit | undefined> = [];
      const noted: typeof fetch = (at, init) => {
        inits.push(init);
        return saying("0x1")(at, init);
      };
      const options = { redirect: "follow", method: "GET", headers: { "x-other": "1" } } as const;
      yield* Eth.chainId().pipe(
        Effect.provide(alone(Transport.http(url))),
        Effect.provideService(FetchHttpClient.RequestInit, options),
        Effect.provideService(FetchHttpClient.Fetch, noted),
      );
      const [{ body: _, signal: __, ...init } = {}] = inits;
      const headers = { "content-type": "application/json" };
      assert.deepStrictEqual(init, { redirect: "follow", method: "POST", headers });
    }),
  );

  it.effect("is stopped when nobody waits for it, while its body is read too", () =>
    Effect.gen(function* () {
      const signals: Array<AbortSignal> = [];
      const never = (body: Promise<string>): typeof fetch => {
        return (_, init) => {
          signals.push(init!.signal!);
          const response = new Response("");
          vi.spyOn(response, "text").mockReturnValue(body);
          return Promise.resolve(response);
        };
      };
      const call = yield* Eth.chainId().pipe(
        Effect.timeoutOption("5 seconds"),
        Effect.provide(alone(Transport.http(url))),
        Effect.provideService(FetchHttpClient.Fetch, never(new Promise(() => {}))),
        Effect.forkChild,
      );
      yield* TestClock.adjust("4 seconds");
      assert.deepStrictEqual(
        signals.map(({ aborted }) => aborted),
        [false],
      );
      yield* TestClock.adjust("1 second");
      assert.isTrue((yield* Fiber.join(call))._tag === "None");
      assert.isTrue(signals[0]!.aborted);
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
});

describe("Transport.httpClient", () => {
  /** The client of a program, which adds a header, over a `fetch` that keeps what it is asked. */
  const client = () => {
    const asked: Array<MockFetch.Asked> = [];
    const server = MockFetch.make((request) => {
      asked.push(request);
      return Effect.succeed(MockHttp.json(MockHttp.result(JSON.parse(request.body), "0x1")));
    });
    const layer = Layer.effect(HttpClient.HttpClient)(
      Effect.map(
        HttpClient.HttpClient,
        HttpClient.mapRequest(HttpClientRequest.setHeader("x-proxy", "a")),
      ),
    ).pipe(Layer.provide(FetchHttpClient.layer), Layer.provide(server));
    return { asked, layer };
  };

  it.effect("asks with the client of the program, and has every option of http", () =>
    Effect.gen(function* () {
      const { asked, layer } = client();
      const connector = Transport.httpClient("https://me:pass@node.test/rpc", {
        headers: { "x-app": "wallet" },
      });
      const chainId = yield* Eth.chainId().pipe(
        Effect.provide(alone(connector).pipe(Layer.provide(layer))),
      );
      assert.strictEqual(chainId, 1);
      const [request] = asked;
      assert.strictEqual(request!.url, "https://node.test/rpc");
      assert.deepStrictEqual(JSON.parse(request!.body), {
        jsonrpc: "2.0",
        id: 0,
        method: "eth_chainId",
        params: [],
      });
      assert.deepInclude(request!.headers, {
        authorization: `Basic ${btoa("me:pass")}`,
        "content-type": "application/json",
        "x-app": "wallet",
        "x-proxy": "a",
      });
      assert.notProperty(request!.headers, "traceparent");
    }),
  );

  it.effect(
    "makes one span, which does not hold the URL, unless the client is told to make none",
    () =>
      Effect.gen(function* () {
        const { layer } = client();
        const connector = Transport.httpClient(`${url}/${marker}`);
        const over = Effect.provide(alone(connector).pipe(Layer.provide(layer)));
        const { spans } = yield* recorded(over(Eth.chainId()));
        assert.notInclude(spans, marker);
        assert.lengthOf(spans.match(/name: 'POST'/g) ?? [], 1);

        const untraced = yield* recorded(
          over(Eth.chainId()).pipe(
            Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
          ),
        );
        assert.notInclude(untraced.spans, "name: 'POST'");
      }),
  );

  it.effect("fails as http does, without the URL", () =>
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
          alone(Transport.httpClient(`https://node.test/${marker}`)).pipe(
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

  const over = alone(Transport.webSocket("ws://node.test"));

  it.effect("is the WebSocket of the platform", () =>
    Effect.gen(function* () {
      vi.stubGlobal("WebSocket", socketSaying("0x1"));
      assert.strictEqual(yield* Eth.chainId().pipe(Effect.provide(over)), 1);
    }),
  );

  it.effect("is the one given, with the URL it opens", () =>
    Effect.gen(function* () {
      const opened: Array<string> = [];
      const Mine = socketSaying("0x2");
      const given = Layer.succeed(Transport.WebSocketConstructor)((url) => {
        opened.push(url);
        return new Mine(url);
      });
      const chainId = yield* Eth.chainId().pipe(Effect.provide(over.pipe(Layer.provide(given))));
      assert.strictEqual(chainId, 2);
      assert.deepStrictEqual(opened, ["ws://node.test"]);
    }),
  );

  it.effect("is Effect's own service where a program gives that one here", () =>
    Effect.gen(function* () {
      const Mine = socketSaying("0x3");
      const given = Layer.effect(Transport.WebSocketConstructor)(Socket.WebSocketConstructor).pipe(
        Layer.provide(Layer.succeed(Socket.WebSocketConstructor)((url) => new Mine(url))),
      );
      const chainId = yield* Eth.chainId().pipe(Effect.provide(over.pipe(Layer.provide(given))));
      assert.strictEqual(chainId, 3);
    }),
  );
});
