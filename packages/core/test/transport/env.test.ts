import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Socket } from "effect/socket";
import { base, mainnet } from "../../src/chains.ts";
import { Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { askedOnce } from "../harness/askedOnce.ts";
import { assertSealed, marker, observed, written } from "../harness/leaks.ts";
import * as MockHttp from "../harness/mockHttp.ts";

/** The environment of a program, as a test writes it. */
const environment = (variables: Record<string, string>) =>
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: variables }));

/** An `HttpClient` that answers every request with `answer`, which is told where it goes. */
const answering = (answer: (url: string, body: any) => Response) =>
  Layer.succeed(HttpClient.HttpClient)(
    HttpClient.make((request, url) => {
      const { body } = request.body as { readonly body: Uint8Array };
      const asked = JSON.parse(new TextDecoder().decode(body));
      return Effect.succeed(HttpClientResponse.fromWeb(request, answer(url.href, asked)));
    }),
  );

/** A node on every chain, at `https://<chain id>.test/…`. */
const node = () => {
  const urls: Array<string> = [];
  const layer = answering((url, body) => {
    urls.push(url);
    const chainId = `0x${Number(new URL(url).hostname.split(".")[0]).toString(16)}`;
    return MockHttp.json(MockHttp.result(body, chainId));
  });
  return { urls, layer };
};

/** The failure of a layer that is built in `variables`. */
const failureOf = <A, E>(
  layer: Layer.Layer<A, E, HttpClient.HttpClient | Socket.WebSocketConstructor>,
  variables: Record<string, string>,
) =>
  Layer.build(layer).pipe(
    Effect.scoped,
    Effect.flip,
    Effect.provide([node().layer, Socket.layerWebSocketConstructorGlobal, environment(variables)]),
  );

describe("Transport.httpFromEnv", () => {
  it.effect("asks the URL of the variable, which is a secret", () =>
    Effect.gen(function* () {
      const { layer, urls } = node();
      const Live = Transport.layer(mainnet.pipe(Transport.httpFromEnv("RPC_URL"))).pipe(
        Layer.provide(layer),
      );
      const url = `https://1.test/v2/${marker}`;
      // a value that was pasted with a line end is the value
      const chainId = yield* Eth.chainId().pipe(
        Effect.provide(Live.pipe(Layer.provide(environment({ RPC_URL: ` ${url}\n` })))),
      );
      assert.strictEqual(chainId, 1);
      assert.isNotEmpty(urls);
      for (const asked of urls) assert.strictEqual(asked, url);
    }),
  );

  it.effect("is named by its variable where a node fails", () =>
    Effect.gen(function* () {
      const down = answering((url) => new Response(`Cannot POST ${url}`, { status: 503 }));
      const Live = Transport.bare(mainnet.pipe(Transport.httpFromEnv("RPC_URL"))).pipe(
        Layer.provide([down, environment({ RPC_URL: `https://1.test/${marker}` })]),
      );
      const seen = yield* observed(
        Transport.Transport.use((transport) => transport.request("eth_gasPrice", [])).pipe(
          askedOnce,
        ),
      ).pipe(Effect.provide(Live));
      assertSealed(seen);
      assert.include(seen.error.message, "<redacted:RPC_URL>");
    }),
  );

  it.effect("has the options of http", () =>
    Effect.gen(function* () {
      // the check of the chain is in no batch
      const { bodies, layer } = MockHttp.make((body) =>
        Effect.succeed(
          MockHttp.json(
            Array.isArray(body)
              ? body.map((call) => MockHttp.result(call, "0x1"))
              : MockHttp.result(body, "0x1"),
          ),
        ),
      );
      const Live = Transport.bare(mainnet.pipe(Transport.httpFromEnv("RPC_URL", { batch: {} })));
      yield* Effect.all([Eth.blockNumber(), Eth.gasPrice()], { concurrency: "unbounded" }).pipe(
        Effect.provide(
          Live.pipe(Layer.provide([layer, environment({ RPC_URL: "https://1.test" })])),
        ),
      );
      assert.deepStrictEqual(
        bodies.filter(Array.isArray).map((batch) => batch.length),
        [2],
      );
    }),
  );

  it.effect("a variable that is not set, or is empty, is named as the layer is built", () =>
    Effect.gen(function* () {
      const Live = Transport.layer(mainnet.pipe(Transport.httpFromEnv("RPC_URL")));
      for (const variables of [{}, { RPC_URL: "" }, { RPC_URL: "  " }]) {
        const error = yield* failureOf(Live, variables);
        assert.instanceOf(error, Transport.UnknownChain);
        assert.strictEqual(error.chainId, 1);
        assert.strictEqual(
          error.message,
          "Transport.httpFromEnv has no URL for chain 1: the variable RPC_URL is not set, or is empty",
        );
      }
    }),
  );

  it.effect("a variable that holds no URL is named, and its value is not said", () =>
    Effect.gen(function* () {
      const Live = Transport.layer(mainnet.pipe(Transport.httpFromEnv("RPC_URL")));
      for (const value of [marker, `node.test/${marker}`, `wss://node.test/${marker}`]) {
        const error = yield* failureOf(Live, { RPC_URL: value });
        assert.strictEqual(
          error.message,
          "Transport.httpFromEnv has no URL for chain 1: the variable RPC_URL holds no URL that can be read. One starts with https://, or http://",
        );
        assert.notInclude(written(error), marker);
      }
    }),
  );

  it.effect("among several chains, it is found out where the chain is first used", () =>
    Effect.gen(function* () {
      const { layer } = node();
      const Live = Transport.chains([
        mainnet.pipe(Transport.httpFromEnv("MAINNET_URL")),
        base.pipe(Transport.httpFromEnv("BASE_URL")),
      ]).pipe(Layer.provide([layer, environment({ MAINNET_URL: "https://1.test" })]));
      yield* Effect.gen(function* () {
        // the layer is built, and the other chain is there
        assert.strictEqual(yield* Eth.chainId().pipe(Transport.on(mainnet)), 1);
        const error = yield* Effect.flip(Eth.chainId().pipe(Transport.on(base)));
        assert.isTrue(error._tag === "TransportUnknownChain" && error.chainId === 8453);
        assert.include(error.message, "the variable BASE_URL is not set, or is empty");
      }).pipe(Effect.provide(Live));
    }),
  );

  it.effect("is a member of several transports as one, and is found out with them", () =>
    Effect.gen(function* () {
      const both = Transport.fallback([
        Transport.http("https://1.test"),
        Transport.httpFromEnv("RPC_URL"),
      ]);
      const error = yield* failureOf(Transport.layer(mainnet.pipe(both)), {});
      assert.include(error.message, "the variable RPC_URL is not set, or is empty");
    }),
  );
});

describe("Transport.webSocketFromEnv", () => {
  it.effect("opens the URL of the variable", () =>
    Effect.gen(function* () {
      const opened: Array<string> = [];
      const url = `wss://node.test/${marker}`;
      class Answering extends EventTarget {
        readyState = 1;
        send(text: string) {
          const data = JSON.stringify(MockHttp.result(JSON.parse(text), "0x1"));
          this.dispatchEvent(new MessageEvent("message", { data }));
        }
        close() {}
      }
      const given = Layer.succeed(Socket.WebSocketConstructor)((url) => {
        opened.push(url);
        return new Answering() as unknown as WebSocket;
      });
      const Live = Transport.layer(mainnet.pipe(Transport.webSocketFromEnv("WS_URL"))).pipe(
        Layer.provide([given, environment({ WS_URL: url })]),
      );
      assert.strictEqual(yield* Eth.chainId().pipe(Effect.provide(Live)), 1);
      assert.deepStrictEqual(opened, [url]);
    }),
  );

  it.effect("names a variable that is not set, and one that holds no such URL", () =>
    Effect.gen(function* () {
      const Live = Transport.layer(mainnet.pipe(Transport.webSocketFromEnv("WS_URL")));
      const none = yield* failureOf(Live, {});
      assert.strictEqual(
        none.message,
        "Transport.webSocketFromEnv has no URL for chain 1: the variable WS_URL is not set, or is empty",
      );
      for (const value of [`wss//node.test/${marker}`, `ipc://node.test/${marker}`]) {
        const wrong = yield* failureOf(Live, { WS_URL: value });
        assert.include(wrong.message, "the variable WS_URL holds no URL that can be read");
        assert.notInclude(written(wrong), marker);
      }
    }),
  );
});
