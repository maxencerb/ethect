import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { Transport } from "../../src/index.ts";
import { mainnet } from "../../src/chains.ts";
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
