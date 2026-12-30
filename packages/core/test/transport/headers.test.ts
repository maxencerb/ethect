import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import type { HttpClient } from "effect/http";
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
  server: Layer.Layer<HttpClient.HttpClient>,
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

/** What a call fails with, everywhere it is written, when the node refuses it with `said`. */
const refusedWith = (
  url: Transport.Url,
  said: string,
  headers?: Transport.HttpOptions["headers"],
) =>
  observed(Eth.chainId()).pipe(
    Effect.provide(
      over(
        url,
        MockHttp.make(() => Effect.succeed(new Response(said, { status: 401 }))).layer,
        headers && { headers },
      ),
    ),
    Effect.map((seen) => ({
      message: seen.error.message,
      all: seen.written + seen.logs + seen.spans,
    })),
  );

describe("a secret that is short", () => {
  it.effect("is in no failure as a Redacted header, with its scheme and without it", () =>
    Effect.gen(function* () {
      const headers = { "x-api-key": Redacted.make("k3y"), "x-token": Redacted.make("Token t0k") };
      const said = "bad k3y, bad Token t0k, bad t0k: a Token is needed, k3yed";
      const { all, message } = yield* refusedWith("https://node.test", said, headers);
      assert.include(
        message,
        "bad <redacted:x-api-key>, bad <redacted:x-token>, bad <redacted:x-token>: a Token is needed, k3yed",
      );
      assert.notMatch(all, /\b(?:k3y|t0k)\b/);
    }),
  );

  it.effect("is left as a plain header: a shorter word than eight is one of any text", () =>
    Effect.gen(function* () {
      const headers = { "x-app": "wallet", "x-key": "8letters" };
      const { message } = yield* refusedWith(
        "https://node.test",
        "no wallet for 8letters",
        headers,
      );
      assert.include(message, "no wallet for <redacted:x-key>");
    }),
  );

  it.effect.each([
    ["the key as the user", "k3yk3yk3y", "https://k3yk3yk3y@node.test"],
    ["the same, with no password", "k3yk3yk3y", "https://k3yk3yk3y:@node.test"],
    ["a user and a password", "h2", "https://k3yk3y:h2@node.test"],
    [
      "a password with percent signs, repeated without them",
      "h/nt 2",
      "https://me:h%2Fnt%202@node.test",
    ],
    ["the same, repeated as it is in the URL", "h%2Fnt%202", "https://me:h%2Fnt%202@node.test"],
  ] as const)("is in no failure from the URL: %s", ([, secret, url]) =>
    Effect.gen(function* () {
      const { username } = new URL(url);
      const said = `${secret} is refused, ${username}:${secret}, "${username}"`;
      for (const given of [url, Redacted.make(url)]) {
        const { all } = yield* refusedWith(given, said);
        assert.notInclude(all, secret);
        assert.notInclude(all, `"${username}"`);
        assert.include(all, "is refused");
      }
    }),
  );

  it.effect("does not take the message apart", () =>
    Effect.gen(function* () {
      const { message } = yield* refusedWith("https://me:a@node.test", "a method for me");
      assert.strictEqual(
        message,
        "node.test answered with HTTP status 401: <redacted:authorization> method for <redacted:authorization>",
      );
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

  it.effect("are sent as UTF-8, whatever is in them", () =>
    Effect.gen(function* () {
      const { asked, layer } = node();
      yield* Eth.chainId().pipe(Effect.provide(over("https://zoë:пароль@node.test", layer)));
      assert.strictEqual(
        asked[0]!.headers["authorization"],
        `Basic ${Buffer.from("zoë:пароль").toString("base64")}`,
      );
    }),
  );

  it.effect("are sent as they are written when a percent sign in them starts no character", () =>
    Effect.gen(function* () {
      const { asked, layer } = node();
      yield* Eth.chainId().pipe(Effect.provide(over("https://me:50%off@node.test", layer)));
      assert.strictEqual(asked[0]!.headers["authorization"], `Basic ${btoa("me:50%off")}`);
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
