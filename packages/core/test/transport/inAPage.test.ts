import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { Transport } from "../../src/index.ts";
import { anvil, mainnet } from "../../src/chains.ts";
import { Eth } from "../../src/rpc.ts";
import * as BrowserFetch from "../harness/browserFetch.ts";
import * as MockHttp from "../harness/mockHttp.ts";

const onMainnet = (body: any) => MockHttp.result(body, "0x1");
const url = "https://node.test";

describe("over HTTP, from a page", () => {
  it.effect.each([
    ["the public URL of the chain", mainnet],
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
      const id = yield* Eth.chainId().pipe(
        // what is traced is what would carry the trace
        Effect.withSpan("a click"),
        Effect.provide(Transport.bare(chain).pipe(Layer.provide(page.layer))),
      );
      assert.strictEqual(id, 1);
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
      const { traceId } = yield* Eth.chainId().pipe(
        Effect.andThen(Effect.currentSpan),
        Effect.withSpan("a click"),
        Effect.provide(Transport.bare(traced).pipe(Layer.provide(own.layer))),
      );
      assert.include(own.sent.at(-1)?.["traceparent"], traceId);

      // and one that does not take it is out of reach of the page
      const refusing = BrowserFetch.make(onMainnet);
      const error = yield* Eth.chainId().pipe(
        Effect.flip,
        Effect.provide(Transport.bare(traced).pipe(Layer.provide(refusing.layer))),
      );
      assert.isTrue(error._tag === "TransportError" && error.reason._tag === "Unreachable");
      assert.strictEqual(refusing.sent.length, 0);
    }),
  );
});

describe("a URL that is absent", () => {
  // as `import.meta.env.VITE_RPC_URL` is, for the types and when nobody set it
  const absent: any = undefined;

  it.effect.each([
    ["http", "undefined", mainnet.pipe(Transport.http(absent))],
    ["http", "empty", mainnet.pipe(Transport.http(""))],
    ["http", "a secret that is undefined", mainnet.pipe(Transport.http(Redacted.make(absent)))],
    ["webSocket", "undefined", mainnet.pipe(Transport.webSocket(absent))],
  ] as const)("of Transport.%s says what to write: %s", ([verb, , chain]) =>
    Effect.gen(function* () {
      const page = BrowserFetch.make(onMainnet);
      const needs = Layer.merge(page.layer, Socket.layerWebSocketConstructorGlobal);
      const message = `Transport.${verb} was given no URL for chain 1. Leave the transport out to use the public node of the chain: url ? chain.pipe(Transport.${verb}(url)) : chain`;

      const alone = yield* Eth.chainId().pipe(
        Effect.provide(Transport.layer(chain).pipe(Layer.provide(needs))),
        Effect.flip,
      );
      assert.deepInclude(alone, { _tag: "TransportUnknownChain", chainId: 1, message });

      const oneOfSeveral = yield* Eth.chainId().pipe(
        Transport.on(mainnet),
        Effect.provide(Transport.chains([anvil, chain]).pipe(Layer.provide(needs))),
        Effect.flip,
      );
      assert.deepInclude(oneOfSeveral, { _tag: "TransportUnknownChain", chainId: 1, message });
      assert.strictEqual(page.sent.length, 0);
    }),
  );

  it("does not compile where the types know it", () => {
    const maybe = undefined as string | undefined;
    // @ts-expect-error a URL that may be absent
    Transport.http(maybe);
    // the condition is a chain, with a transport or without
    const layer: Layer.Layer<Transport.Transport, Transport.UnknownChain> = Transport.bare(
      maybe ? mainnet.pipe(Transport.http(maybe)) : mainnet,
    ).pipe(Layer.provide(FetchHttpClient.layer));
    assert.isTrue(Layer.isLayer(layer));
  });
});
