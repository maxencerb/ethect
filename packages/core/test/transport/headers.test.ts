import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { assertSealed, marker, observed } from "../harness/leaks.ts";
import * as MockFetch from "../harness/mockFetch.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { alone } from "../harness/transports.ts";

/** A node that keeps what it was sent. */
const node = () => {
  const asked: Array<MockFetch.Asked> = [];
  const layer = MockFetch.make((request) => {
    asked.push(request);
    return Effect.succeed(MockHttp.json(MockHttp.result(JSON.parse(request.body), "0x1")));
  });
  return { asked, layer };
};

const over = (
  url: Transport.Url,
  server: Layer.Layer<never>,
  options?: Transport.HttpOptions,
): Layer.Layer<Transport.Transport> =>
  alone(Transport.http(url, options)).pipe(Layer.provide(server));

/** What a server may do with a header: repeat it, in every place of an answer. */
const repeating = {
  "a 401 that repeats it": () => new Response(`Bad token ${marker}`, { status: 401 }),
  "a body that is not JSON": () => new Response(`<p>${marker}</p>`),
  "an error of the node": (id: number) =>
    MockHttp.json(MockHttp.error({ id }, -32000, `Unknown key ${marker}`, { key: [marker] })),
} as const;

describe("the headers of a request", () => {
  it.effect("go with each request, and a secret one is unwrapped for it alone", () =>
    Effect.gen(function* () {
      const { asked, layer } = node();
      const headers = { "X-App": "wallet", authorization: Redacted.make("Bearer a-token") };
      yield* Effect.andThen(Eth.chainId(), Eth.gasPrice()).pipe(
        Effect.provide(over("https://node.test", layer, { headers })),
      );
      const each = {
        "content-type": "application/json",
        "x-app": "wallet",
        authorization: "Bearer a-token",
      };
      assert.deepStrictEqual(
        asked.map((request) => request.headers),
        [each, each],
      );
    }),
  );

  it.effect("go with a batch once, and with the trace headers", () =>
    Effect.gen(function* () {
      const asked: Array<MockFetch.Asked> = [];
      const layer = MockFetch.make((request) => {
        asked.push(request);
        const calls: Array<{ id: number }> = JSON.parse(request.body);
        return Effect.succeed(MockHttp.json(calls.map((call) => MockHttp.result(call, "0x1"))));
      });
      const options = { headers: { "x-app": "wallet" }, batch: {}, traceHeaders: true };
      yield* Effect.all([Eth.chainId(), Eth.gasPrice()], { concurrency: "unbounded" }).pipe(
        Effect.withSpan("a click"),
        Effect.provide(over("https://node.test", layer, options)),
      );
      assert.lengthOf(asked, 1);
      assert.sameMembers(Object.keys(asked[0]!.headers), [
        "content-type",
        "x-app",
        "traceparent",
        "b3",
      ]);
    }),
  );

  for (const [kind, value] of [
    ["a secret header", Redacted.make(`Bearer ${marker}`)],
    ["a plain one", `Bearer ${marker}`],
  ] as const) {
    it.effect.each(Object.entries(repeating))(
      `${kind} is in no failure, log or span: %s`,
      ([, by]) =>
        Effect.gen(function* () {
          const server = MockHttp.make(({ id }) => Effect.succeed(by(id)));
          const headers = { Authorization: value };
          const seen = yield* observed(Eth.chainId()).pipe(
            Effect.provide(over("https://node.test", server.layer, { headers })),
          );
          assertSealed(seen);
          assert.include(seen.written, "<redacted:authorization>");
        }),
    );
  }

  it.effect("one that cannot be sent is a request that failed, which does not say its value", () =>
    Effect.gen(function* () {
      const { asked, layer } = node();
      const headers = { authorization: Redacted.make(`Bearer\n${marker}`) };
      const seen = yield* observed(Eth.chainId()).pipe(
        Effect.provide(over("https://node.test", layer, { headers })),
      );
      assertSealed(seen);
      assert.isTrue(
        seen.error._tag === "TransportError" && seen.error.reason._tag === "Unreachable",
      );
      assert.lengthOf(asked, 0);
    }),
  );
});

describe("a user and a password in the URL", () => {
  it.effect("are an Authorization header, and are not in the URL that is asked", () =>
    Effect.gen(function* () {
      const { asked, layer } = node();
      for (const url of [
        "https://me:p%40ss@node.test/rpc?a=1",
        Redacted.make("https://me:p%40ss@node.test/rpc?a=1"),
      ]) {
        yield* Eth.chainId().pipe(Effect.provide(over(url, layer)));
      }
      const one = ["https://node.test/rpc?a=1", `Basic ${btoa("me:p@ss")}`];
      assert.deepStrictEqual(
        asked.map(({ headers, url }) => [url, headers["authorization"]]),
        [one, one],
      );
    }),
  );

  it.effect("give way to the header the program gives", () =>
    Effect.gen(function* () {
      const { asked, layer } = node();
      const headers = { Authorization: "Bearer a-token" };
      yield* Eth.chainId().pipe(
        Effect.provide(over("https://me:pass@node.test", layer, { headers })),
      );
      assert.strictEqual(asked[0]!.headers["authorization"], "Bearer a-token");
    }),
  );

  it.effect("a path with an @ in it is a path", () =>
    Effect.gen(function* () {
      const { asked, layer } = node();
      yield* Eth.chainId().pipe(Effect.provide(over("https://node.test/@me", layer)));
      assert.strictEqual(asked[0]!.url, "https://node.test/@me");
      assert.notProperty(asked[0]!.headers, "authorization");
    }),
  );

  it.effect.each(Object.entries(repeating))("are in no failure, log or span: %s", ([, by]) =>
    Effect.gen(function* () {
      const basic = btoa(`me:${marker}`);
      const server = MockHttp.make(({ id }) => Effect.succeed(by(id)));
      const echo = MockHttp.make(() =>
        Effect.succeed(new Response(`Basic ${basic} is refused`, { status: 403 })),
      );
      for (const url of [
        `https://me:${marker}@node.test`,
        Redacted.make(`https://me:${marker}@node.test`),
      ]) {
        assertSealed(yield* observed(Eth.chainId()).pipe(Effect.provide(over(url, server.layer))));
        const seen = yield* observed(Eth.chainId()).pipe(Effect.provide(over(url, echo.layer)));
        assertSealed(seen);
        assert.notInclude(seen.written + seen.logs + seen.spans, basic);
      }
    }),
  );
});
