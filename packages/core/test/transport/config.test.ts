import { assert, describe, it } from "@effect/vitest";
import { Config, ConfigProvider, Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { base, mainnet } from "../../src/chains.ts";
import { Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { askedOnce } from "../harness/askedOnce.ts";
import { assertSealed, marker, observed, written } from "../harness/leaks.ts";
import * as MockFetch from "../harness/mockFetch.ts";
import * as MockHttp from "../harness/mockHttp.ts";

/** The environment of a program, as a test writes it. */
const environment = (variables: Record<string, string>) =>
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: variables }));

/** A node on every chain, at `https://<chain id>.test/…`. */
const node = () => {
  const urls: Array<string> = [];
  const layer = MockFetch.make(({ body, url }) => {
    urls.push(url);
    const chainId = `0x${Number(new URL(url).hostname.split(".")[0]).toString(16)}`;
    return Effect.succeed(MockHttp.json(MockHttp.result(JSON.parse(body), chainId)));
  });
  return { urls, layer };
};

/** The failure of a layer that is built in `variables`. */
const failureOf = <A, E>(layer: Layer.Layer<A, E>, variables: Record<string, string>) =>
  Layer.build(layer).pipe(Effect.scoped, Effect.flip, Effect.provide(environment(variables)));

describe("Transport.httpConfig", () => {
  it.effect("asks the URL of the variable, which is a secret", () =>
    Effect.gen(function* () {
      const { layer, urls } = node();
      const Live = Transport.layer(
        mainnet.pipe(Transport.httpConfig(Config.Redacted("RPC_URL"))),
      ).pipe(Layer.provide(layer));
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
      const down = MockFetch.make(({ url }) =>
        Effect.succeed(new Response(`Cannot POST ${url}`, { status: 503 })),
      );
      const Live = Transport.bare(
        mainnet.pipe(Transport.httpConfig(Config.Redacted("RPC_URL"))),
      ).pipe(Layer.provide([down, environment({ RPC_URL: `https://1.test/${marker}` })]));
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
      const asked: Array<MockFetch.Asked> = [];
      const layer = MockFetch.make((request) => {
        asked.push(request);
        return Effect.succeed(MockHttp.json(MockHttp.result(JSON.parse(request.body), "0x1")));
      });
      const options = { headers: { "x-app": "wallet" } };
      yield* Eth.chainId().pipe(
        Effect.provide(
          Transport.layer(
            mainnet.pipe(Transport.httpConfig(Config.Redacted("RPC_URL"), options)),
          ).pipe(Layer.provide([layer, environment({ RPC_URL: "https://1.test" })])),
        ),
      );
      assert.strictEqual(asked[0]!.headers["x-app"], "wallet");
    }),
  );

  it.effect("a variable that is not set, or is empty, is named as the layer is built", () =>
    Effect.gen(function* () {
      const Live = Transport.layer(
        mainnet.pipe(Transport.httpConfig(Config.Redacted("RPC_URL"))),
      ).pipe(Layer.provide(FetchHttpClient.layer));
      for (const variables of [{}, { RPC_URL: "" }, { RPC_URL: "  " }]) {
        const error = yield* failureOf(Live, variables);
        assert.instanceOf(error, Transport.UnknownChain);
        assert.strictEqual(error.chainId, 1);
        assert.strictEqual(
          error.message,
          "Transport.httpConfig found no URL for Ethereum (chain 1): the variable RPC_URL is not set, or is empty",
        );
      }
    }),
  );

  it.effect("a variable that holds no URL is named, and its value is not said", () =>
    Effect.gen(function* () {
      const Live = Transport.layer(
        mainnet.pipe(Transport.httpConfig(Config.Redacted("RPC_URL"))),
      ).pipe(Layer.provide(FetchHttpClient.layer));
      for (const value of [marker, `node.test/${marker}`, `wss://node.test/${marker}`]) {
        const error = yield* failureOf(Live, { RPC_URL: value });
        assert.strictEqual(
          error.message,
          "Transport.httpConfig found no URL for Ethereum (chain 1) in the variable RPC_URL: one starts with https://, or http://",
        );
        assert.notInclude(written(error), marker);
      }
    }),
  );

  it.effect("among several chains, it is found out where the chain is first used", () =>
    Effect.gen(function* () {
      const { layer } = node();
      const Live = Transport.chains([
        mainnet.pipe(Transport.httpConfig(Config.Redacted("MAINNET_URL"))),
        base.pipe(Transport.httpConfig(Config.Redacted("BASE_URL"))),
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
        Transport.httpConfig(Config.Redacted("RPC_URL")),
      ]);
      const error = yield* failureOf(
        Transport.layer(mainnet.pipe(both)).pipe(Layer.provide(FetchHttpClient.layer)),
        {},
      );
      assert.include(error.message, "the variable RPC_URL is not set, or is empty");
    }),
  );

  it.effect("the Config is any: a nested name, a second one, a URL made of a key", () =>
    Effect.gen(function* () {
      const alchemy = Config.Redacted("ALCHEMY_KEY").pipe(
        Config.map((key) => Redacted.make(`https://1.test/v2/${Redacted.value(key)}`)),
      );
      const configs: ReadonlyArray<
        readonly [Config.Config<Transport.Url | URL>, Record<string, string>, string, string]
      > = [
        [
          Config.Redacted("URL").pipe(Config.nested("RPC")),
          { RPC_URL: `https://1.test/${marker}` },
          `https://1.test/${marker}`,
          "<redacted:RPC_URL>",
        ],
        [
          Config.Redacted("RPC_URL").pipe(Config.orElse(() => Config.Redacted("RPC_BACKUP"))),
          { RPC_BACKUP: `https://1.test/${marker}` },
          `https://1.test/${marker}`,
          "<redacted:RPC_BACKUP>",
        ],
        [alchemy, { ALCHEMY_KEY: marker }, `https://1.test/v2/${marker}`, "<redacted:ALCHEMY_KEY>"],
        // what is no secret is named by its host, as for `Transport.http`
        [
          Config.String("RPC_URL"),
          { RPC_URL: "https://1.test/rpc" },
          "https://1.test/rpc",
          "1.test",
        ],
        [Config.URL("RPC_URL"), { RPC_URL: "https://1.test/rpc" }, "https://1.test/rpc", "1.test"],
      ];
      for (const [config, variables, url, name] of configs) {
        const { layer, urls } = node();
        const names: Array<string> = [];
        const noting = Transport.wrap({
          request: (request, next, { transport }) => {
            names.push(transport);
            return next(request);
          },
        });
        yield* Eth.chainId().pipe(
          Effect.provide(
            Transport.layer(mainnet.pipe(Transport.httpConfig(config), noting)).pipe(
              Layer.provide([layer, environment(variables)]),
            ),
          ),
        );
        assert.deepStrictEqual([...new Set(urls)], [url]);
        // the wrap is told the name too, once the URL is read
        assert.deepStrictEqual([...new Set(names)], [name]);
      }
    }),
  );

  it.effect("names what was asked for last, or all of what a wrong URL is made of", () =>
    Effect.gen(function* () {
      const failing = (
        config: Config.Config<Transport.Url | URL>,
        variables: Record<string, string>,
      ) =>
        failureOf(
          Transport.layer(mainnet.pipe(Transport.httpConfig(config))).pipe(
            Layer.provide(FetchHttpClient.layer),
          ),
          variables,
        );
      const either = Config.Redacted("RPC_URL").pipe(
        Config.orElse(() => Config.Redacted("RPC_BACKUP")),
      );
      const none = yield* failing(either, {});
      assert.include(none.message, "the variable RPC_BACKUP is not set, or is empty");
      const parts = Config.all([Config.String("HOST"), Config.Redacted("KEY")]).pipe(
        Config.map(([host, key]) => Redacted.make(`${host}/${Redacted.value(key)}`)),
      );
      const half = yield* failing(parts, { HOST: "1.test" });
      assert.include(half.message, "the variable KEY is not set, or is empty");
      const wrong = yield* failing(parts, { HOST: "1.test", KEY: marker });
      assert.include(wrong.message, " in the variables HOST and KEY: one starts with https://");
      assert.notInclude(written(wrong), marker);
      // a value that the Config itself refuses is there, and is not said either
      const refused = yield* failing(Config.URL("RPC_URL"), { RPC_URL: marker });
      assert.include(refused.message, " in the variable RPC_URL: one starts with https://");
      assert.notInclude(written(refused), marker);
    }),
  );

  it.effect("a source that cannot be read is said, and what it says is left behind", () =>
    Effect.gen(function* () {
      const broken = ConfigProvider.layer(
        ConfigProvider.make(() =>
          Effect.fail(new ConfigProvider.SourceError({ message: `No file ${marker}` })),
        ),
      );
      const error = yield* Layer.build(
        Transport.layer(mainnet.pipe(Transport.httpConfig(Config.Redacted("RPC_URL")))).pipe(
          Layer.provide(FetchHttpClient.layer),
        ),
      ).pipe(Effect.scoped, Effect.flip, Effect.provide(broken));
      assert.include(error.message, "the variable RPC_URL cannot be read");
      assert.notInclude(written(error), marker);
    }),
  );
});

describe("Transport.webSocketConfig", () => {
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
      const Live = Transport.layer(
        mainnet.pipe(Transport.webSocketConfig(Config.Redacted("WS_URL"))),
      ).pipe(Layer.provide([given, environment({ WS_URL: url })]));
      assert.strictEqual(yield* Eth.chainId().pipe(Effect.provide(Live)), 1);
      assert.deepStrictEqual(opened, [url]);
    }),
  );

  it.effect("names a variable that is not set, and one that holds no such URL", () =>
    Effect.gen(function* () {
      const Live = Transport.layer(
        mainnet.pipe(Transport.webSocketConfig(Config.Redacted("WS_URL"))),
      ).pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal));
      const none = yield* failureOf(Live, {});
      assert.strictEqual(
        none.message,
        "Transport.webSocketConfig found no URL for Ethereum (chain 1): the variable WS_URL is not set, or is empty",
      );
      for (const value of [`wss//node.test/${marker}`, `ipc://node.test/${marker}`]) {
        const wrong = yield* failureOf(Live, { WS_URL: value });
        assert.include(wrong.message, " in the variable WS_URL: one starts with wss://, or ws://");
        assert.notInclude(written(wrong), marker);
      }
    }),
  );
});
