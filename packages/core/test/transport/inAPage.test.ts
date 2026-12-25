import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { Transport } from "../../src/index.ts";
import { anvil, mainnet } from "../../src/chains.ts";
import { Eth } from "../../src/rpc.ts";
import { askedOnce } from "../harness/askedOnce.ts";
import { chain } from "../harness/chains.ts";
import * as BrowserFetch from "../harness/browserFetch.ts";
import * as MockHttp from "../harness/mockHttp.ts";

const onMainnet = (body: any) => MockHttp.result(body, "0x1");
const url = "https://node.test";

describe("over HTTP, from a page", () => {
  it.effect.each([
    ["the node that the chain names", mainnet.pipe(Transport.http())],
    ["a URL", mainnet.pipe(Transport.http(url))],
    ["a secret URL", mainnet.pipe(Transport.http(Redacted.make(url)))],
    ["calls in a batch", mainnet.pipe(Transport.http(url, { batch: {} }))],
    [
      "several nodes",
      mainnet.pipe(Transport.fallback([Transport.http(url), Transport.http(`${url}/2`)])),
    ],
  ] as const)("a request asks the node for nothing but JSON: %s", ([, chain]) =>
    Effect.gen(function* () {
      const page = BrowserFetch.make((body) =>
        Array.isArray(body) ? body.map(onMainnet) : onMainnet(body),
      );
      const price = yield* Eth.gasPrice().pipe(
        // what is traced is what would carry the trace
        Effect.withSpan("a click"),
        Effect.provide(Transport.bare(chain).pipe(Layer.provide(page.layer))),
      );
      assert.strictEqual(price, 1n);
      assert.isAbove(page.sent.length, 0);
      for (const headers of page.sent) {
        assert.deepStrictEqual(headers, { "content-type": "application/json" });
      }
    }),
  );

  it.effect.each([
    ["a URL", url, {}],
    ["a secret URL", Redacted.make(url), {}],
    ["calls in a batch", url, { batch: {} }],
  ] as const)("the trace goes with the request for a node of one's own: %s", ([, at, options]) =>
    Effect.gen(function* () {
      const traced = mainnet.pipe(Transport.http(at, { ...options, traceHeaders: true }));
      const own = BrowserFetch.make(
        (body) => (Array.isArray(body) ? body.map(onMainnet) : onMainnet(body)),
        ["content-type", "traceparent", "b3"],
      );
      yield* Eth.gasPrice().pipe(
        Effect.withSpan("a click"),
        Effect.provide(Transport.bare(traced).pipe(Layer.provide(own.layer))),
      );
      assert.isAbove(own.sent.length, 0);

      // and one that does not take it is out of reach of the page
      const refusing = BrowserFetch.make(onMainnet);
      const error = yield* Eth.blockNumber().pipe(
        askedOnce,
        Effect.flip,
        Effect.provide(Transport.bare(traced).pipe(Layer.provide(refusing.layer))),
      );
      assert.isTrue(error._tag === "TransportError" && error.reason._tag === "Unreachable");
      assert.strictEqual(refusing.sent.length, 0);
    }),
  );
});

/** Runs `program` as in a page of `https://app.example`. */
const inAPage = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      (globalThis as any).location = new URL("https://app.example/wallet");
    }),
    () => program,
    () => Effect.sync(() => delete (globalThis as any).location),
  );

describe("what is given for a URL", () => {
  // as `import.meta.env.VITE_RPC_URL` is, for the types and when nobody set it
  const absent: any = undefined;
  const wiped = Redacted.make("https://node.test");
  Redacted.wipeUnsafe(wiped);

  const none =
    "Transport.http was given no URL for Ethereum (chain 1). Give one, or write Transport.http() for the one that the chain names.";
  const unreadable =
    "Transport.http was given a URL that cannot be read for Ethereum (chain 1): it starts with https://, or http://";

  it.effect.each([
    ["undefined", mainnet.pipe(Transport.http(absent)), none],
    ["null", mainnet.pipe(Transport.http(null as any)), none],
    ["empty", mainnet.pipe(Transport.http("")), none],
    ["spaces", mainnet.pipe(Transport.http("  \n")), none],
    ["a secret that is undefined", mainnet.pipe(Transport.http(Redacted.make(absent))), none],
    ["a secret that is empty", mainnet.pipe(Transport.http(Redacted.make(""))), none],
    ["a secret that was wiped", mainnet.pipe(Transport.http(wiped)), none],
    [
      "undefined, one of several",
      mainnet.pipe(Transport.fallback([Transport.http(url), Transport.http(absent)])),
      none,
    ],
    [
      "undefined, for a chain that names none",
      chain(1, { rpc: { http: [] } }).pipe(Transport.http(absent)),
      "Transport.http was given no URL for Chain 1 (chain 1). Give one.",
    ],
    [
      "undefined, of a WebSocket",
      mainnet.pipe(Transport.webSocket(absent)),
      "Transport.webSocket was given no URL for Ethereum (chain 1). Give one.",
    ],
    [
      "undefined, of a WebSocket, for a chain that names one",
      chain(1, { rpc: { http: [], webSocket: ["wss://node.test"] } }).pipe(
        Transport.webSocket(absent),
      ),
      "Transport.webSocket was given no URL for Chain 1 (chain 1). Give one, or write Transport.webSocket() for the one that the chain names.",
    ],
    [
      "none, for a chain that names none",
      chain(1, { rpc: { http: [] } }).pipe(Transport.http()),
      "Chain 1 (chain 1) has no URL in its rpc.http. Give one, chain.pipe(Transport.http(url))",
    ],
    [
      "none, of a WebSocket, for a chain that names none",
      mainnet.pipe(Transport.webSocket()),
      "Ethereum (chain 1) has no URL in its rpc.webSocket. Give one, chain.pipe(Transport.webSocket(url))",
    ],
    [
      "none, of a WebSocket, for a chain that names no URL",
      chain(1, { rpc: { http: [], webSocket: ["node.test"] } }).pipe(Transport.webSocket()),
      "The first URL in the rpc.webSocket of Chain 1 (chain 1) cannot be read: it starts with wss://, or ws://",
    ],
    ["the word undefined", mainnet.pipe(Transport.http("undefined")), unreadable],
    ["no scheme", mainnet.pipe(Transport.http("node.test/v2/k3y")), unreadable],
    ["no scheme, and a port", mainnet.pipe(Transport.http("node.test:8545/v2/k3y")), unreadable],
    [
      "a port that is no number",
      mainnet.pipe(Transport.http("https://node.test:p/k3y")),
      unreadable,
    ],
    [
      "a secret with no scheme",
      mainnet.pipe(Transport.http(Redacted.make("node.test/k3y"))),
      unreadable,
    ],
    [
      "no scheme, of a WebSocket",
      mainnet.pipe(Transport.webSocket("node.test/v2/k3y")),
      "Transport.webSocket was given a URL that cannot be read for Ethereum (chain 1): it starts with wss://, or ws://",
    ],
  ] as const)("says what to write, before anything is sent: %s", ([, given, message]) =>
    Effect.gen(function* () {
      const page = BrowserFetch.make(onMainnet);
      const needs = Layer.merge(page.layer, Socket.layerWebSocketConstructorGlobal);
      const alone = Eth.chainId().pipe(
        Effect.provide(Transport.layer(given).pipe(Layer.provide(needs))),
        Effect.flip,
      );
      const oneOfSeveral = Eth.chainId().pipe(
        Transport.on(mainnet),
        Effect.provide(
          Transport.chains([anvil.pipe(Transport.http()), given]).pipe(Layer.provide(needs)),
        ),
        Effect.flip,
      );
      // the same on a server and in a page, where a browser would read a path of the page
      for (const asked of [alone, oneOfSeveral, inAPage(alone), inAPage(oneOfSeveral)]) {
        assert.deepInclude(yield* asked, { _tag: "TransportUnknownChain", chainId: 1, message });
      }
      assert.strictEqual(page.sent.length, 0);
    }),
  );

  it.effect("a path is on the site of the page, and cannot be read on a server", () =>
    Effect.gen(function* () {
      const page = BrowserFetch.make((body) => MockHttp.error(body, -32000, "no /rpc for /rpc"));
      const asked = Eth.blockNumber().pipe(
        Effect.provide(
          Transport.bare(mainnet.pipe(Transport.http("/rpc"))).pipe(Layer.provide(page.layer)),
        ),
        Effect.flip,
      );
      const onServer = yield* asked;
      assert.deepInclude(onServer, { _tag: "TransportUnknownChain", message: unreadable });
      const inPage = yield* inAPage(asked);
      // it is a word like another, and is not looked for in a text
      assert.deepInclude(inPage, { _tag: "RpcError", message: "no /rpc for /rpc" });
    }),
  );

  it.effect("a request that fails in a page names its site for a path", () =>
    Effect.gen(function* () {
      const failing = MockHttp.make(() => Effect.fail(new TypeError("Failed to fetch")));
      const error = yield* Eth.blockNumber().pipe(
        Effect.provide(
          Transport.bare(mainnet.pipe(Transport.http("/rpc"))).pipe(Layer.provide(failing.layer)),
        ),
        askedOnce,
        Effect.flip,
        inAPage,
      );
      assert.include(error.message, "The HTTP request to app.example failed: Failed to fetch (");
    }),
  );

  it("does not compile where the types know it", () => {
    const maybe = undefined as string | undefined;
    // @ts-expect-error a URL that may be absent
    Transport.http(maybe);
    const layer: Layer.Layer<Transport.Transport, Transport.UnknownChain> = Transport.bare(
      mainnet.pipe(maybe ? Transport.http(maybe) : Transport.http()),
    ).pipe(Layer.provide(FetchHttpClient.layer));
    assert.isTrue(Layer.isLayer(layer));
  });
});
