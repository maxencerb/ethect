import { type AddressInfo, createServer } from "node:net";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Redacted, Schedule, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { CodecError, Err, Transport, TransportError } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { assertSealed, marker, observed, written } from "../harness/leaks.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { alone } from "../harness/transports.ts";

// The key is everywhere a provider may put one: the host, the path and the query.
const host = `${marker}.node.test`;
const path = `/v2/${marker}?apikey=${marker}`;
const httpUrl = `http://${host}:8545${path}`;
const wsUrl = `ws://${host}:8546${path}`;

// The same, as a program that does not know better writes them: the key is in the path.
const plainHttpUrl = `http://node.test:8545${path}`;
const plainWsUrl = `ws://node.test:8546${path}`;

// What a runtime fails a request with when nobody listens: the host is in its last cause.
const nobodyListens = () =>
  new TypeError("fetch failed", {
    cause: Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), {
      code: "ENOTFOUND",
      hostname: host,
    }),
  });

/** The ways an HTTP endpoint fails a call, each repeating the URL it was asked as servers do. */
const httpFailures = {
  "nobody listening": () => Effect.fail(nobodyListens()),
  "a 500": () => Effect.succeed(new Response(`Cannot POST ${path}`, { status: 500 })),
  "a body that is not JSON": () =>
    Effect.succeed(new Response(`<html>No upstream for ${httpUrl}</html>`)),
  "an error of the node that repeats the key": (body: any) =>
    Effect.succeed(MockHttp.json(MockHttp.error(body, -32000, `Unknown key ${marker} at ${host}`))),
  "an error of the node that repeats the URL in its data": (body: any) =>
    Effect.succeed(
      MockHttp.json(
        MockHttp.error(body, -32000, "No upstream", {
          upstream: httpUrl,
          tried: [{ [host]: `POST ${path}` }],
        }),
      ),
    ),
  "a revert whose data repeats the URL beside its bytes": (body: any) =>
    Effect.succeed(
      MockHttp.json(
        MockHttp.error(body, 3, "execution reverted", { data: "0xdeadbeef", by: httpUrl }),
      ),
    ),
  "an answer that is not JSON-RPC": () => Effect.succeed(MockHttp.json({ host, path })),
};

const overHttp = (
  url: Transport.Url,
  respond: (body: any) => Effect.Effect<Response, unknown>,
  options?: Transport.HttpOptions,
) =>
  Effect.provide(
    alone(Transport.http(url, options)).pipe(Layer.provide(MockHttp.make(respond).layer)),
  );

/** A port of this machine that was free a moment ago: nobody listens there. */
const closedPort = Effect.callback<number>((resume) => {
  const server = createServer();
  server.listen(0, () => {
    const { port } = server.address() as AddressInfo;
    server.close(() => resume(Effect.succeed(port)));
  });
});

describe("a secret URL stays secret, over HTTP", () => {
  it.effect.each(Object.entries(httpFailures))("failed by %s", ([, respond]) =>
    Effect.gen(function* () {
      const seen = yield* observed(Eth.chainId()).pipe(overHttp(Redacted.make(httpUrl), respond));
      assertSealed(seen);
      // the call has its span, which the test read
      assert.include(seen.spans, "eth_chainId");
      assert.include(["TransportError", "RpcError"], seen.error._tag);
    }),
  );

  it.effect.each(Object.entries(httpFailures))("failed by %s, in a batch", ([, respond]) =>
    Effect.gen(function* () {
      // the endpoint answers the batch as it answers one call: no call of it is answered
      const seen = yield* observed(Eth.chainId()).pipe(
        overHttp(Redacted.make(httpUrl), ([body]) => respond(body), { batch: {} }),
      );
      assertSealed(seen);
    }),
  );

  it.effect("failed by an answer of a batch that is not JSON-RPC and repeats the URL", () =>
    Effect.gen(function* () {
      const seen = yield* observed(Eth.chainId()).pipe(
        overHttp(
          Redacted.make(httpUrl),
          ([body]) =>
            Effect.succeed(
              MockHttp.json([{ id: body.id, error: `No route to ${httpUrl}`, [host]: [path] }]),
            ),
          { batch: {} },
        ),
      );
      assertSealed(seen);
      assert.deepStrictEqual(seen.error._tag === "TransportError" && seen.error.reason, {
        _tag: "MalformedResponse",
        body: { id: 0, error: "No route to <redacted>", "<redacted>": ["<redacted>"] },
      });
    }),
  );

  it.effect("a key that the start of an answer cuts in two is not in the message", () =>
    Effect.gen(function* () {
      const body = `${"x".repeat(95)} ${marker} is over its rate`;
      const { error } = yield* observed(Eth.chainId()).pipe(
        overHttp(Redacted.make(httpUrl), () => Effect.succeed(new Response(body))),
      );
      assert.strictEqual(
        error.message,
        `The answer is not valid JSON-RPC: ${"x".repeat(95)} <red…`,
      );
    }),
  );

  it.effect("is named by its label in the message, and keeps what else a failure says", () =>
    Effect.gen(function* () {
      const keyed = Redacted.make(httpUrl, { label: "mainnet" });
      const refused = yield* observed(Eth.chainId()).pipe(
        overHttp(keyed, httpFailures["nobody listening"]),
      );
      // why it failed is what the system said, under the "fetch failed" of the platform
      assert.strictEqual(
        refused.error.message,
        "The HTTP request to <redacted:mainnet> failed: getaddrinfo ENOTFOUND <redacted:mainnet>",
      );
      // the cause is a plain error: the tag of the client's, and its message without the URL
      const cause = (refused.error as { readonly cause: Error & { readonly _tag: string } }).cause;
      assert.strictEqual(cause._tag, "HttpClientError");
      assert.strictEqual(cause.message, "Transport error (POST <redacted:mainnet>)");
      assert.deepStrictEqual(Object.keys(cause), ["_tag"]);
      assert.deepStrictEqual(JSON.parse(JSON.stringify(refused.error)).cause, {
        _tag: "HttpClientError",
        message: "Transport error (POST <redacted:mainnet>)",
        cause: {
          _tag: "TypeError",
          message: "fetch failed",
          cause: {
            _tag: "Error",
            code: "ENOTFOUND",
            message: "getaddrinfo ENOTFOUND <redacted:mainnet>",
          },
        },
      });
      // and so are the causes under it, down to what the system said
      assert.include(written(refused.error), "TypeError: fetch failed");
      assert.include(written(refused.error), "getaddrinfo ENOTFOUND <redacted:mainnet>");

      const status = yield* observed(Eth.chainId()).pipe(overHttp(keyed, httpFailures["a 500"]));
      assert.strictEqual(
        status.error.message,
        "<redacted:mainnet> answered with HTTP status 500: Cannot POST <redacted:mainnet>",
      );
      assert.deepStrictEqual(status.error._tag === "TransportError" && status.error.reason, {
        _tag: "HttpStatus",
        status: 500,
        body: "Cannot POST <redacted:mainnet>",
      });
      // a failure that had no cause gets none
      assert.isFalse("cause" in status.error);

      const node = yield* observed(Eth.chainId()).pipe(
        overHttp(keyed, httpFailures["an error of the node that repeats the key"]),
      );
      assert.strictEqual(
        node.error.message,
        "Unknown key <redacted:mainnet> at <redacted:mainnet>",
      );
      assert.isTrue(node.error._tag === "RpcError" && node.error.code === -32000);
    }),
  );

  it.effect("the data of a node's error keeps its bytes, and all of it that is not the URL", () =>
    Effect.gen(function* () {
      // a key that is hex too: the bytes of a revert are left alone, whatever they hold
      const hexKey = "0123456789abcdef";
      const keyed = Redacted.make(`https://node.test/v2/${hexKey}`);
      const dataOf = (data: unknown) =>
        Effect.map(
          observed(Eth.chainId()).pipe(
            overHttp(keyed, (body) =>
              Effect.succeed(MockHttp.json(MockHttp.error(body, 3, "execution reverted", data))),
            ),
          ),
          ({ error }) => (error._tag === "RpcError" ? error.data : error),
        );
      for (const bytes of [`0x${hexKey}`, `0xDEAD${hexKey}`, `Reverted 0x${hexKey}`, "0x"]) {
        assert.strictEqual(yield* dataOf(bytes), bytes);
        assert.deepStrictEqual(yield* dataOf({ data: bytes }), { data: bytes });
      }
      assert.deepStrictEqual(
        yield* dataOf({ data: `0x${hexKey}`, max: 5000, by: [`key ${hexKey}`, null, true] }),
        { data: `0x${hexKey}`, max: 5000, by: ["key <redacted>", null, true] },
      );
    }),
  );

  // JSON is read at any depth, and what goes through it by recursion is not: 14 kB were enough
  it.effect.each([
    { of: "lists", open: "[", close: "]" },
    { of: "objects", open: '{"by":', close: "}" },
    { of: "errors", open: '{"code":-32603,"message":"inner","data":', close: "}" },
  ])("the data of a node's error is a hundred levels deep at most: $of", ({ close, open }) =>
    Effect.gen(function* () {
      const deep = `${open.repeat(20_000)}"${path}"${close.repeat(20_000)}`;
      const { error } = yield* observed(Eth.chainId()).pipe(
        overHttp(Redacted.make(httpUrl), ({ id }: any) =>
          Effect.succeed(
            new Response(
              `{"jsonrpc":"2.0","id":${id},"error":{"code":-32603,"message":"no","data":${deep}}}`,
            ),
          ),
        ),
      );
      if (error._tag !== "RpcError") return assert.fail(String(error));
      assert.deepStrictEqual([error.code, error.message], [-32603, "no"]);
      const said = JSON.stringify(error.data);
      assert.lengthOf(said.split(open), 101);
      assert.include(said, `"<deeper than 100 levels>"`);
    }),
  );

  it.effect("its requests have a span, which says nothing of it", () =>
    Effect.gen(function* () {
      const seen = yield* observed(Eth.chainId()).pipe(
        overHttp(Redacted.make(httpUrl, { label: "mainnet" }), httpFailures["a 500"]),
      );
      assertSealed(seen);
      assert.include(seen.spans, "http.request.method");
      assert.include(seen.spans, "<redacted:mainnet>");
    }),
  );

  it.effect.each(Object.entries(httpFailures))(
    "a plain URL is its host, failed by %s",
    ([, respond]) =>
      Effect.gen(function* () {
        const seen = yield* observed(Eth.chainId()).pipe(overHttp(plainHttpUrl, respond));
        // neither the failure nor a span holds the path or the query
        for (const text of [seen.written, seen.logs, seen.spans]) assert.notInclude(text, path);
        assert.include(seen.spans, "node.test");
      }),
  );

  it.effect("a plain URL is named by its host, in the message and in the cause", () =>
    Effect.gen(function* () {
      const refused = yield* observed(Eth.chainId()).pipe(
        overHttp(plainHttpUrl, () => Effect.fail(new TypeError(`Failed to fetch ${plainHttpUrl}`))),
      );
      assert.strictEqual(
        refused.error.message,
        "The HTTP request to node.test:8545 failed: Failed to fetch node.test:8545 (a page is told no more: the console of the browser says whether the node was out of reach, or CORS keeps this site from it)",
      );
      assert.deepStrictEqual(JSON.parse(JSON.stringify(refused.error)).cause, {
        _tag: "HttpClientError",
        message: "Transport error (POST node.test:8545)",
        cause: { _tag: "TypeError", message: "Failed to fetch node.test:8545" },
      });

      const status = yield* observed(Eth.chainId()).pipe(
        overHttp(plainHttpUrl, httpFailures["a 500"]),
      );
      assert.strictEqual(
        status.error.message,
        "node.test:8545 answered with HTTP status 500: Cannot POST node.test:8545",
      );
      assert.deepStrictEqual(status.error._tag === "TransportError" && status.error.reason, {
        _tag: "HttpStatus",
        status: 500,
        body: "Cannot POST node.test:8545",
      });
    }),
  );

  it.effect("a word of the path of a plain URL is a word like another", () =>
    Effect.gen(function* () {
      const { error } = yield* observed(Eth.chainId()).pipe(
        overHttp("https://node.test/rpc/ethereum", (body) =>
          Effect.succeed(MockHttp.json(MockHttp.error(body, -32000, "ethereum is syncing"))),
        ),
      );
      assert.strictEqual(error.message, "ethereum is syncing");
    }),
  );

  it.effect("a piece of its path said decoded is not left", () =>
    Effect.gen(function* () {
      const encoded = `https://node.test/v2/${encodeURIComponent(`${marker} of mine`)}`;
      const seen = yield* observed(Eth.chainId()).pipe(
        overHttp(Redacted.make(encoded), (body) =>
          Effect.succeed(
            MockHttp.json(MockHttp.error(body, -32000, `Unknown key ${marker} of mine`)),
          ),
        ),
      );
      assertSealed(seen);
      assert.strictEqual(seen.error.message, "Unknown key <redacted>");
    }),
  );

  // Node tries each address of `localhost`, and its failure says nothing but in its `errors`.
  it.live("says ECONNREFUSED where no node was started, on localhost", () =>
    Effect.gen(function* () {
      const port = yield* closedPort;
      const { error } = yield* observed(Eth.chainId()).pipe(
        Effect.provide(alone(Transport.http(`http://localhost:${port}`))),
        Effect.provide(FetchHttpClient.layer),
      );
      // one reason for each address that was tried
      const [said, ...reasons] = error.message.split(/failed: |, /);
      assert.strictEqual(said, `The HTTP request to localhost:${port} `);
      assert.isNotEmpty(reasons);
      for (const reason of reasons) {
        assert.match(reason, new RegExp(`^connect ECONNREFUSED .+:${port}$`));
      }
      const causes: Array<any> = [];
      for (let at: any = error; at !== undefined; at = at.cause) causes.push(at);
      assert.strictEqual(causes.at(-1).code, "ECONNREFUSED");
      assert.include(causes.at(-1).message, "connect ECONNREFUSED");
    }),
  );

  it.live("a real request that nobody answers", () =>
    Effect.gen(function* () {
      const url = `http://127.0.0.1:1/${marker}?apikey=${marker}`;
      const seen = yield* observed(Eth.chainId()).pipe(
        Effect.provide(alone(Transport.http(Redacted.make(url)))),
        Effect.provide(FetchHttpClient.layer),
      );
      assertSealed(seen);
      assert.isTrue(
        seen.error._tag === "TransportError" && seen.error.reason._tag === "Unreachable",
      );
    }),
  );
});

/** A failure as an app sends it over a wire: encoded by its Schema, and written as JSON. */
const sent = (schema: Schema.Codec<any, any>, error: unknown): string =>
  JSON.stringify(Schema.encodeUnknownSync(schema)(error));

describe("a plain URL is its host, where a text repeats it", () => {
  const key = "k3y-S3cr3t-12345";
  const url = `https://rpc.example.com/v2/${key}?apikey=${key}&sig=${key}`;
  const at = "rpc.example.com";

  it.effect.each([
    // what it is found by: its path, after a host
    ["as it was given", url, `fetch ${url}`, `fetch ${at}`],
    ["in brackets", url, `Transport error (POST ${url})`, `Transport error (POST ${at})`],
    ["with a query of another client", url, `${url.split("?")[0]}?apikey=${key}&sig=REDACTED`, at],
    ["with its port", url, `https://rpc.example.com:443/v2/${key}?a=1 is down`, `${at} is down`],
    ["on another host", url, `sent on to https://eu.example.com/v2/${key}`, `sent on to ${at}`],
    [
      "with no scheme",
      url,
      `connect to rpc.example.com/v2/${key} failed`,
      `connect to ${at} failed`,
    ],
    [
      "with a password",
      `https://me:${key}@rpc.example.com/v2/${key}`,
      `at https://me:${key}@rpc.example.com/v2/${key}`,
      `at ${at}`,
    ],
    ["in capitals", url, `HTTPS://RPC.EXAMPLE.COM/V2/${key.toUpperCase()}`, at],
    ["in a text of JSON", url, `https:\\/\\/rpc.example.com\\/v2\\/${key}`, at],
    ["in a text of HTML", url, `<a href="${url.replaceAll("&", "&amp;")}">`, `<a href="${at}">`],
    // its path alone
    ["its path", url, `Cannot POST /v2/${key}`, `Cannot POST ${at}`],
    ["its path and its query", url, `Cannot POST /v2/${key}?apikey=${key}.`, `Cannot POST ${at}`],
    ["its path, at the start", url, `/v2/${key}: not found`, `${at}: not found`],
    ["its path, with more after it", url, `no route /v2/${key}/eth`, `no route ${at}/eth`],
    [
      "its path, with its last slash",
      `https://${at}/v2/${key}/`,
      `GET /v2/${key}/ HTTP/1.1`,
      `GET ${at} HTTP/1.1`,
    ],
    ["its path, without its last slash", `https://${at}/v2/${key}/`, `GET /v2/${key}`, `GET ${at}`],
    ["its path, decoded", `https://${at}/v2/my%20long%20key`, "GET /v2/my long key", `GET ${at}`],
    // a URL whose key is in its query, and one with none
    [
      "a query on no path",
      `https://${at}?apikey=${key}`,
      `https://${at}/?apikey=${key}, or /?apikey=${key}`,
      `${at} or ${at}`,
    ],
    [
      "a password on no path",
      `https://me:${key}@${at}`,
      `https://me:${key}@${at}/ is refused`,
      `${at} is refused`,
    ],
    ["a page of the same host", `https://${at}`, `see https://${at}/docs`, `see ${at}/docs`],
    // what is left as it is
    [
      "the link of a provider",
      `https://rpc.ankr.com/`,
      "on https://www.ankr.com/rpc/ and /rpc",
      undefined,
    ],
    [
      "the end of another path",
      "https://rpc.sentio.xyz/mainnet",
      "sepolia/mainnet, or mainnet",
      undefined,
    ],
    [
      "a longer path",
      "https://rpc.sentio.xyz/mainnet",
      "no /mainnet-2 and no /mainnets",
      undefined,
    ],
    ["its key alone", url, `Invalid API key: ${key}`, undefined],
    ["a host that is a word", "http://rpc:8545", "rpc error: rpc 1/2 is down", undefined],
  ] as const)("%s", ([, given, said, written]) =>
    Effect.gen(function* () {
      const { error } = yield* observed(Eth.chainId()).pipe(
        overHttp(given, (body) =>
          Effect.succeed(MockHttp.json(MockHttp.error(body, -32000, said))),
        ),
      );
      assert.strictEqual(error.message, written ?? said);
    }),
  );

  it.effect("reads a long answer once, and a batch of a thousand calls as one", () =>
    Effect.gen(function* () {
      let looked = 0;
      const page = `<html>${"0123456789abcdef".repeat(1000)} /v2/${key}</html>`;
      // the text of the failure, read by nobody but the seal
      const answered = {
        toString: () => (looked++, page),
      };
      const seen = yield* Effect.all(
        Array.from({ length: 1000 }, () => Effect.flip(Eth.chainId())),
        { concurrency: "unbounded" },
      ).pipe(
        overHttp(url, () => Effect.succeed(new Response(String(answered), { status: 502 })), {
          batch: {},
        }),
      );
      assert.strictEqual(looked, 1);
      // every call of the batch has the one failure
      assert.strictEqual(new Set(seen).size, 1);
      assert.notInclude(written(seen[0]), key);
    }),
  );
});

describe("a secret URL stays secret, in a failure that crosses a wire", () => {
  it.effect.each(Object.entries(httpFailures))("failed by %s", ([, respond]) =>
    Effect.gen(function* () {
      const { error } = yield* observed(Eth.chainId()).pipe(
        overHttp(Redacted.make(httpUrl), respond),
      );
      const written = sent(Transport.Error, error);
      assert.notInclude(written, marker);
      // and the test did look: the failure is there, with its message
      assert.include(written, `"_tag":"${error._tag}"`);
      assert.include(written, JSON.stringify(error.message));
    }),
  );

  it.effect("the cause of a transport failure is never written", () =>
    Effect.gen(function* () {
      const { error } = yield* observed(Eth.chainId()).pipe(
        overHttp(plainHttpUrl, () =>
          Effect.fail(new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED") })),
        ),
      );
      assert.isTrue(error._tag === "TransportError");
      // the message says why, and the cause itself is left out
      assert.include(written((error as TransportError.TransportError).cause), "fetch failed");
      const encoded: unknown = Schema.encodeUnknownSync(Transport.Error)(error);
      assert.deepStrictEqual(encoded, {
        _tag: "TransportError",
        reason: { _tag: "Unreachable" },
        message: "The HTTP request to node.test:8545 failed: connect ECONNREFUSED",
      });

      // a cause that holds a secret, under a message that does not
      const planted = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The HTTP request to <redacted> failed",
        cause: new Error(`connect ECONNREFUSED ${host}`, { cause: { apikey: marker } }),
      });
      assert.notInclude(sent(Err.schema(TransportError.TransportError), planted), marker);
    }),
  );

  it.effect("what a codec failure keeps of its cause holds no URL", () =>
    Effect.gen(function* () {
      // the node answers with what is not a chain id: the call fails after the transport
      const { error } = yield* observed(Eth.chainId()).pipe(
        overHttp(Redacted.make(httpUrl), (body) =>
          Effect.succeed(MockHttp.json(MockHttp.result(body, { chainId: "mainnet" }))),
        ),
      );
      assert.isTrue(error._tag === "CodecError");
      const encoded = Schema.encodeUnknownSync(Err.schema(CodecError.CodecError))(error) as {
        readonly _tag: string;
        readonly cause: object;
      };
      // the name and the message of the SchemaError, and no stack, no issue, no cause
      assert.deepStrictEqual(Object.keys(encoded.cause).toSorted(), ["message", "name"]);
      assert.notInclude(JSON.stringify(encoded), marker);
      assert.include(JSON.stringify(encoded), "eth_chainId");
    }),
  );
});

/** What a WebSocket does once it is made, in a test. */
type Behaviour = "refuses" | "drops" | "throws";

// As a runtime's WebSocket: its events carry what went wrong, the URL included, and the
// socket itself, which holds it too.
class FakeWebSocket extends EventTarget {
  readyState = 0;
  readonly url: string;
  readonly behaviour: Behaviour;
  constructor(url: string, behaviour: Behaviour) {
    super();
    if (behaviour === "throws") {
      throw new SyntaxError(`Failed to construct 'WebSocket': The URL '${url}' is invalid.`);
    }
    this.url = url;
    this.behaviour = behaviour;
    queueMicrotask(() => (behaviour === "refuses" ? this.fail() : this.open()));
  }
  private open() {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }
  private fail() {
    const error = new Error(`connect ECONNREFUSED ${this.url}`);
    this.dispatchEvent(Object.assign(new Event("error"), { error, message: error.message }));
    this.close(1006, "");
  }
  // the node hangs up on the first call, and says why with the address it was reached at
  send() {
    queueMicrotask(() => this.close(1011, `No upstream for ${this.url}`));
  }
  close(code = 1000, reason = "") {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason }));
  }
}

const overWebSocket = (url: Transport.Url, behaviour: Behaviour) =>
  Effect.provide(
    // one attempt: a transport that gives up fails its subscriptions too
    alone(Transport.webSocket(url, { reconnect: Schedule.recurs(0), keepAlive: false })).pipe(
      Layer.provide(
        Layer.succeed(Socket.WebSocketConstructor)(
          (url) => new FakeWebSocket(url, behaviour) as unknown as globalThis.WebSocket,
        ),
      ),
    ),
  );

describe("a secret URL stays secret, over WebSocket", () => {
  it.effect.each([
    ["nobody listening", "refuses", "Unreachable"],
    ["a dropped socket", "drops", "ConnectionLost"],
    ["a URL the socket cannot use", "throws", "Unreachable"],
  ] as const)("failed by %s", ([, behaviour, reason]) =>
    Effect.gen(function* () {
      const seen = yield* observed(Eth.chainId()).pipe(
        overWebSocket(Redacted.make(wsUrl), behaviour),
      );
      assertSealed(seen);
      assert.isTrue(seen.error._tag === "TransportError" && seen.error.reason._tag === reason);
    }),
  );

  it.effect("in the failure of a subscription, as in a call's", () =>
    Effect.gen(function* () {
      yield* Effect.gen(function* () {
        const { opened } = yield* Transport.Subscriptions;
        const ended = [
          Stream.runDrain(Eth.subscribe.newHeads()),
          Stream.runDrain(opened(["newHeads"])),
        ];
        for (const error of yield* Effect.all(ended.map(Effect.flip))) {
          assert.notInclude(written(error), marker);
          assert.strictEqual(error._tag, "TransportError");
        }
      }).pipe(overWebSocket(Redacted.make(wsUrl), "refuses"));
    }),
  );

  it.effect("keeps what else a failure says: the tag of what was met, and its message", () =>
    Effect.gen(function* () {
      const keyed = Redacted.make(wsUrl, { label: "mainnet" });
      const dropped = yield* observed(Eth.chainId()).pipe(overWebSocket(keyed, "drops"));
      const cause = (dropped.error as { readonly cause: Error & { readonly _tag: string } }).cause;
      assert.strictEqual(cause._tag, "SocketError");
      assert.strictEqual(cause.message, "1011: No upstream for <redacted:mainnet>");

      const unusable = yield* observed(Eth.chainId()).pipe(overWebSocket(keyed, "throws"));
      assert.include(
        written(unusable.error),
        "SyntaxError: Failed to construct 'WebSocket': The URL '<redacted:mainnet>' is invalid.",
      );
    }),
  );

  it.effect.each(["drops", "throws"] as const)(
    "a plain URL is its host, in the failure of a socket that %s",
    (behaviour) =>
      Effect.gen(function* () {
        const seen = yield* observed(Eth.chainId()).pipe(overWebSocket(plainWsUrl, behaviour));
        assertSealed(seen);
        assert.include(seen.written, "node.test:8546");
      }),
  );

  it.live("a real connection that nobody accepts", () =>
    Effect.gen(function* () {
      const url = `ws://127.0.0.1:1/${marker}?apikey=${marker}`;
      const seen = yield* observed(Eth.chainId()).pipe(
        Effect.provide(alone(Transport.webSocket(Redacted.make(url)))),
        Effect.provide(Socket.layerWebSocketConstructorGlobal),
      );
      assertSealed(seen);
      assert.isTrue(
        seen.error._tag === "TransportError" && seen.error.reason._tag === "Unreachable",
      );
    }),
  );
});
