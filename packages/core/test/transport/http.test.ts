import { assert, describe, it } from "@effect/vitest";
import { Duration, Effect, Exit, Fiber, Layer, Redacted, Schedule } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { TestClock } from "effect/testing";
import { Address, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { chain } from "../harness/chains.ts";
import { cut } from "../harness/cut.ts";
import * as MockFetch from "../harness/mockFetch.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { alone } from "../harness/transports.ts";

const url = "http://node.test";

/** Runs `effect` over HTTP against a server answering with `respond`. */
const against = (
  respond: (body: any) => Effect.Effect<Response, unknown>,
  options?: Transport.HttpOptions,
) => {
  const server = MockHttp.make(respond);
  const layer = alone(Transport.http(url, options)).pipe(Layer.provide(server.layer));
  return { server, run: Effect.provide(layer) };
};

const failure = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.flip(effect);

describe("http", () => {
  it.effect("sends plain JSON-RPC 2.0 and nothing else", () =>
    Effect.gen(function* () {
      const { server, run } = against((body) =>
        Effect.succeed(MockHttp.json(MockHttp.result(body, "0x1"))),
      );
      // inside a span, which must not leak into the request
      yield* run(
        Effect.all([Eth.chainId(), Effect.flip(Eth.getBlockByNumber("latest", false))]),
      ).pipe(Effect.withSpan("caller"));
      assert.deepStrictEqual(server.bodies, [
        { jsonrpc: "2.0", id: 0, method: "eth_chainId", params: [] },
        { jsonrpc: "2.0", id: 1, method: "eth_getBlockByNumber", params: ["latest", false] },
      ]);
    }),
  );

  it.effect("fails with the node's error", () =>
    Effect.gen(function* () {
      const { run } = against((body) =>
        Effect.succeed(MockHttp.json(MockHttp.error(body, -32601, "Method not found"))),
      );
      const error = yield* run(failure(Eth.chainId()));
      assert.strictEqual(error._tag, "RpcError");
      assert.deepInclude(error, { code: -32601, message: "Method not found" });
    }),
  );

  it.effect("takes an error that names no request for the node's error", () =>
    Effect.gen(function* () {
      const { run } = against(() =>
        Effect.succeed(
          MockHttp.json({ jsonrpc: "2.0", error: { code: -32700, message: "Parse error" } }),
        ),
      );
      const error = yield* run(failure(Eth.chainId()));
      assert.isTrue(error._tag === "RpcError" && error.reason._tag === "ParseError");
    }),
  );

  it.effect("leaves out the params a caller left undefined at the end", () =>
    Effect.gen(function* () {
      const { server, run } = against((body) =>
        Effect.succeed(MockHttp.json(MockHttp.result(body, "0x1"))),
      );
      yield* run(
        Effect.all([Eth.getBalance(Address.zero, undefined), Eth.getBalance(Address.zero)]),
      );
      assert.deepStrictEqual(
        server.bodies.map((body) => body.params),
        [[Address.zero], [Address.zero]],
      );
      // one left out in the middle has no place on the wire: nothing is sent
      const error = yield* run(failure(Eth.call({}, undefined, {})));
      assert.isTrue(error._tag === "CodecError" && error.on === "params");
      assert.strictEqual(server.bodies.length, 2);
    }),
  );

  it.effect("reads a JSON-RPC error sent with an error status", () =>
    Effect.gen(function* () {
      const { run } = against((body) =>
        Effect.succeed(MockHttp.json(MockHttp.error(body, -32005, "Slow down"), 429)),
      );
      const error = yield* run(failure(Eth.chainId()));
      assert.isTrue(error._tag === "RpcError" && error.reason._tag === "RateLimited");
      assert.deepStrictEqual(error._tag === "RpcError" && error.http, { status: 429 });
    }),
  );

  it.effect.each([
    ["seconds", "120", Duration.minutes(2)],
    ["a date", "Thu, 01 Jan 1970 00:01:00 GMT", Duration.minutes(1)],
    ["a word", "soon", undefined],
    ["no number of seconds", "Infinity", undefined],
    ["an exponent", "1e2", undefined],
    ["hex", "0x10", undefined],
    ["a sign", "+5", undefined],
    ["a fraction", "1.5", undefined],
    ["nothing", "", undefined],
    [
      "a number of any length",
      "9".repeat(400),
      Duration.nanos(BigInt("9".repeat(400)) * 10n ** 9n),
    ],
    ["a date of another kind", "1970-01-01T00:01:00Z", undefined],
    ["a date that is none", "Thu, 99 Jan 1970 00:01:00 GMT", undefined],
  ] as const)("keeps how long a server asks to wait: %s", ([, header, wait]) =>
    Effect.gen(function* () {
      const said = { status: 429, headers: { "retry-after": header } };
      const expected = wait === undefined ? { status: 429 } : { status: 429, retryAfter: wait };
      const page = against(() => Effect.succeed(new Response("Slow down", said)));
      const refused = yield* page.run(failure(Eth.chainId()));
      assert.deepStrictEqual(refused._tag === "TransportError" && refused.reason, {
        _tag: "HttpStatus",
        body: "Slow down",
        ...expected,
      });
      const node = against((body) =>
        Effect.succeed(
          new Response(JSON.stringify(MockHttp.error(body, -32005, "Slow down")), said),
        ),
      );
      const limited = yield* node.run(failure(Eth.chainId()));
      assert.deepStrictEqual(limited._tag === "RpcError" && limited.http, expected);
    }),
  );

  it.effect.each([
    [
      "a page of HTML",
      `<html>\n  <body>${"x".repeat(200)}`,
      `is not valid JSON-RPC: <html> <body>${"x".repeat(87)}…`,
    ],
    ["another JSON", `{"hello":"world"}`, `is not valid JSON-RPC: {"hello":"world"}`],
    ["nothing", "", "is empty, and not JSON-RPC"],
  ])("says the start of an answer it cannot read: %s", ([, body, said]) =>
    Effect.gen(function* () {
      const { run } = against(() => Effect.succeed(new Response(body)));
      const error = yield* run(failure(Eth.chainId()));
      assert.strictEqual(error.message, `The answer ${said}`);
    }),
  );

  it.effect("fails with the HTTP status when the body is not JSON-RPC", () =>
    Effect.gen(function* () {
      const { run } = against(() => Effect.succeed(new Response("Bad gateway", { status: 502 })));
      const error = yield* run(failure(Eth.chainId()));
      assert.isTrue(error._tag === "TransportError");
      assert.deepStrictEqual(error._tag === "TransportError" && error.reason, {
        _tag: "HttpStatus",
        status: 502,
        body: "Bad gateway",
      });
    }),
  );

  it.effect.each([
    ["text that is not JSON", "<html>"],
    ["JSON that is not a response", JSON.stringify({ hello: "world" })],
    ["an empty body", ""],
  ])("fails with MalformedResponse on %s", ([, body]) =>
    Effect.gen(function* () {
      const { run } = against(() => Effect.succeed(new Response(body)));
      const error = yield* run(failure(Eth.chainId()));
      assert.deepStrictEqual(error._tag === "TransportError" && error.reason, {
        _tag: "MalformedResponse",
        body,
      });
    }),
  );

  it.effect("fails with Unreachable when no response comes", () =>
    Effect.gen(function* () {
      const { run } = against(() => Effect.fail(new Error("ECONNREFUSED")));
      const error = yield* run(failure(Eth.chainId()));
      assert.isTrue(error._tag === "TransportError" && error.reason._tag === "Unreachable");
    }),
  );

  it.effect("fails with a CodecError when the result has the wrong shape", () =>
    Effect.gen(function* () {
      const { run } = against((body) =>
        Effect.succeed(MockHttp.json(MockHttp.result(body, 31337))),
      );
      const error = yield* run(failure(Eth.chainId()));
      assert.isTrue(error._tag === "CodecError" && error.on === "result");
      assert.strictEqual(error._tag === "CodecError" && error.method, "eth_chainId");
    }),
  );

  it.effect("never sends params it cannot encode", () =>
    Effect.gen(function* () {
      const { server, run } = against(() => Effect.die("not reached"));
      const error = yield* run(failure(Eth.feeHistory(-1, "latest", [])));
      assert.isTrue(error._tag === "CodecError" && error.on === "params");
      assert.deepStrictEqual(server.bodies, []);
    }),
  );

  it.effect("lets the caller time out a slow node", () =>
    Effect.gen(function* () {
      let aborted = false;
      const { run } = against(() =>
        Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => (aborted = true)))),
      );
      const call = yield* run(Eth.chainId()).pipe(
        Effect.timeoutOption("5 seconds"),
        Effect.forkChild,
      );
      yield* TestClock.adjust("5 seconds");
      assert.isTrue((yield* Fiber.join(call))._tag === "None");
      assert.isTrue(aborted);
    }),
  );
});

describe("http, to a URL that is a secret", () => {
  it.effect("sends to the URL itself, and a failure names it `<redacted>`", () =>
    Effect.gen(function* () {
      const asked: Array<string> = [];
      const server = MockFetch.make(({ url }) => {
        asked.push(url);
        return Effect.succeed(new Response("down", { status: 503 }));
      });
      const keyed = Redacted.make("http://node.test/v1/a-key", { label: "mainnet" });
      const error = yield* failure(Eth.chainId()).pipe(
        Effect.provide(alone(Transport.http(keyed)).pipe(Layer.provide(server))),
      );
      assert.deepStrictEqual(asked, ["http://node.test/v1/a-key"]);
      assert.strictEqual(error.message, "<redacted:mainnet> answered with HTTP status 503: down");
    }),
  );
});

describe("httpClient", () => {
  it.effect("what is set on the HttpClient applies: retries", () =>
    Effect.gen(function* () {
      let attempts = 0;
      const server = MockHttp.make((body) =>
        Effect.succeed(
          ++attempts < 3
            ? new Response("Too many requests", { status: 429 })
            : MockHttp.json(MockHttp.result(body, "0x1")),
        ),
      );
      const Retrying = Layer.effect(HttpClient.HttpClient)(
        Effect.map(
          HttpClient.HttpClient,
          HttpClient.retryTransient({ schedule: Schedule.spaced("1 second") }),
        ),
      ).pipe(Layer.provide(FetchHttpClient.layer), Layer.provide(server.layer));
      const call = yield* Eth.chainId().pipe(
        Effect.provide(alone(Transport.http(url)).pipe(Layer.provide(Retrying))),
        Effect.forkChild,
      );
      yield* TestClock.adjust("2 seconds");
      assert.strictEqual(yield* Fiber.join(call), 1);
      assert.strictEqual(attempts, 3);
    }),
  );
});

describe("http batching", () => {
  const echoMethods = (body: any) =>
    Effect.succeed(
      MockHttp.json(
        // answered out of order
        [...body].reverse().map((request: any) => MockHttp.result(request, `0x${request.id + 1}`)),
      ),
    );

  it.effect("sends the calls made together as one batch and matches the answers by id", () =>
    Effect.gen(function* () {
      const { server, run } = against(echoMethods, { batch: {} });
      const results = yield* run(
        Effect.all([Eth.blockNumber(), Eth.gasPrice(), Eth.chainId()], {
          concurrency: "unbounded",
        }),
      );
      assert.deepStrictEqual(results, [1n, 2n, 3]);
      assert.strictEqual(server.bodies.length, 1);
      assert.deepStrictEqual(
        server.bodies[0].map((request: any) => request.method),
        ["eth_blockNumber", "eth_gasPrice", "eth_chainId"],
      );
    }),
  );

  it.effect("asks the chain of a node once beside the first batch, and batches it after that", () =>
    Effect.gen(function* () {
      const server = MockHttp.make((body) =>
        Effect.succeed(
          MockHttp.json(
            Array.isArray(body)
              ? body.map((request: any) => MockHttp.result(request, "0x1"))
              : MockHttp.result(body, "0x1"),
          ),
        ),
      );
      const three = Effect.all([Eth.blockNumber(), Eth.gasPrice(), Eth.chainId()], {
        concurrency: "unbounded",
      });
      yield* Effect.andThen(three, three).pipe(
        Effect.provide(Transport.bare(chain(1).pipe(Transport.http(url, { batch: {} })))),
        Effect.provide(server.layer),
      );
      assert.deepStrictEqual(
        server.bodies.map((body) =>
          Array.isArray(body) ? body.map((request: any) => request.method) : body.method,
        ),
        [
          "eth_chainId",
          ["eth_blockNumber", "eth_gasPrice"],
          ["eth_blockNumber", "eth_gasPrice", "eth_chainId"],
        ],
      );
    }),
  );

  it.effect("splits batches at maxSize", () =>
    Effect.gen(function* () {
      const { server, run } = against(echoMethods, { batch: { maxSize: 2 } });
      yield* run(
        Effect.all(
          Array.from({ length: 5 }, () => Eth.blockNumber()),
          { concurrency: "unbounded" },
        ),
      );
      assert.deepStrictEqual(
        server.bodies.map((batch) => batch.length),
        [2, 2, 1],
      );
    }),
  );

  it.effect("collects the calls made within the window", () =>
    Effect.gen(function* () {
      const { server, run } = against(echoMethods, { batch: { window: "10 millis" } });
      yield* run(
        Effect.gen(function* () {
          const first = yield* Effect.forkChild(Eth.blockNumber());
          yield* TestClock.adjust("5 millis");
          const second = yield* Effect.forkChild(Eth.blockNumber());
          yield* TestClock.adjust("4 millis");
          assert.strictEqual(server.bodies.length, 0);
          yield* TestClock.adjust("1 millis");
          yield* Fiber.join(first);
          yield* Fiber.join(second);
        }),
      );
      assert.strictEqual(server.bodies.length, 1);
      assert.strictEqual(server.bodies[0].length, 2);
    }),
  );

  it.effect("a call made after a batch that everybody gave up leaves in one of its own", () =>
    Effect.gen(function* () {
      const { server, run } = against(echoMethods, { batch: { window: "10 millis" } });
      const block = yield* run(
        Effect.gen(function* () {
          const left = yield* Effect.forkChild(Eth.gasPrice());
          yield* TestClock.adjust("5 millis");
          yield* Fiber.interrupt(left);
          const asked = yield* Effect.forkChild(Eth.blockNumber());
          // its own window, from the moment it was made
          yield* TestClock.adjust("9 millis");
          assert.strictEqual(server.bodies.length, 0);
          yield* TestClock.adjust("1 millis");
          return asked.pollUnsafe();
        }),
      );
      assert.deepStrictEqual(block, Exit.succeed(1n));
      assert.deepStrictEqual(
        server.bodies.map((batch) => batch.map((request: any) => request.method)),
        [["eth_blockNumber"]],
      );
    }),
  );

  it.effect("a batch whose first call was cut leaves with the next call", () =>
    Effect.gen(function* () {
      const { server, run } = against(echoMethods, { batch: { window: "10 millis" } });
      yield* run(
        Effect.gen(function* () {
          // its timer never goes off: on Workers it stops with the request it is of
          yield* cut(Eth.gasPrice());
          const joined = yield* Effect.forkChild(Eth.blockNumber(), { startImmediately: true });
          yield* TestClock.adjust("1 second");
          assert.lengthOf(server.bodies, 0);
          const next = yield* Effect.forkChild(Eth.blockNumber(), { startImmediately: true });
          // the answer is the id and one more
          assert.strictEqual(yield* Fiber.join(joined), 2n);
          assert.isUndefined(next.pollUnsafe());
          yield* TestClock.adjust("10 millis");
          assert.strictEqual(yield* Fiber.join(next), 3n);
        }),
      );
      assert.deepStrictEqual(
        server.bodies.map((batch) => batch.map((request: any) => request.method)),
        [["eth_gasPrice", "eth_blockNumber"], ["eth_blockNumber"]],
      );
    }),
  );

  it.effect("a call that cannot be written does not keep the request of the others", () =>
    Effect.gen(function* () {
      let aborted = false;
      const { server, run } = against(
        () => Effect.onInterrupt(Effect.never, () => Effect.sync(() => (aborted = true))),
        { batch: {} },
      );
      yield* run(
        Effect.gen(function* () {
          const { request } = yield* Transport.Transport;
          const unwritable = yield* Effect.forkChild(Effect.flip(request("eth_x", [1n])));
          const reading = yield* Effect.forkChild(Eth.blockNumber());
          assert.strictEqual((yield* Fiber.join(unwritable)).reason._tag, "Unserializable");
          yield* TestClock.adjust("1 millis");
          assert.strictEqual(server.bodies.length, 1);
          yield* Fiber.interrupt(reading);
        }),
      );
      assert.isTrue(aborted);
    }),
  );

  it.effect("fails only the call whose answer has an error or is missing", () =>
    Effect.gen(function* () {
      const { run } = against(
        ([ok, bad]) =>
          Effect.succeed(
            MockHttp.json([
              MockHttp.result(ok, "0x7"),
              MockHttp.error(bad, -32601, "Method not found"),
            ]),
          ),
        { batch: {} },
      );
      const [ok, bad, missing] = yield* run(
        Effect.all(
          [
            Effect.result(Eth.blockNumber()),
            Effect.result(Eth.gasPrice()),
            Effect.result(Eth.chainId()),
          ],
          { concurrency: "unbounded" },
        ),
      );
      assert.isTrue(ok._tag === "Success" && ok.success === 7n);
      assert.isTrue(bad._tag === "Failure" && bad.failure._tag === "RpcError");
      assert.isTrue(
        missing._tag === "Failure" &&
          missing.failure._tag === "TransportError" &&
          missing.failure.reason._tag === "MalformedResponse",
      );
    }),
  );

  it.effect("a call that is answered twice has the answer that says it was done", () =>
    Effect.gen(function* () {
      const { run } = against(
        ([first, second]: any) =>
          Effect.succeed(
            MockHttp.json([
              MockHttp.result(first, "0x1"),
              MockHttp.error(second, -32000, "already known"),
              MockHttp.error(first, -32000, "already known"),
              MockHttp.result(second, "0x2"),
            ]),
          ),
        { batch: {} },
      );
      const both = Effect.all([Eth.blockNumber(), Eth.gasPrice()], { concurrency: "unbounded" });
      assert.deepStrictEqual(yield* run(both), [1n, 2n]);
    }),
  );

  it.effect("leaves an element alone whose id is an object, whatever is in it", () =>
    Effect.gen(function* () {
      const { run } = against(
        ([asked]) =>
          Effect.succeed(
            MockHttp.json([
              { id: { toString: 1, valueOf: 1 }, result: "0x1" },
              MockHttp.result(asked, "0x7"),
              { id: [asked.id], result: "0x2" },
            ]),
          ),
        { batch: {} },
      );
      assert.strictEqual(yield* run(Eth.blockNumber()), 7n);
    }),
  );

  it.effect("fails only the call named by an element that is not JSON-RPC", () =>
    Effect.gen(function* () {
      const { run } = against(
        ([first, second]) =>
          Effect.succeed(
            MockHttp.json([
              { jsonrpc: "2.0", id: first.id, error: "rate limited" },
              MockHttp.result(second, "0x7"),
            ]),
          ),
        { batch: {} },
      );
      const [first, second] = yield* run(
        Effect.all([Effect.result(Eth.blockNumber()), Effect.result(Eth.gasPrice())], {
          concurrency: "unbounded",
        }),
      );
      assert.isTrue(
        first._tag === "Failure" &&
          first.failure._tag === "TransportError" &&
          first.failure.reason._tag === "MalformedResponse",
      );
      assert.isTrue(second._tag === "Success" && second.success === 7n);
    }),
  );

  it.effect("sends the batch without a call that cannot be written", () =>
    Effect.gen(function* () {
      const { server, run } = against(echoMethods, { batch: {} });
      const [unwritable, written] = yield* run(
        Effect.all(
          [
            // a bigint is not JSON: this goes to the transport without a method's schemas
            Effect.result(Transport.Transport.use((transport) => transport.request("eth_x", [1n]))),
            Effect.result(Eth.blockNumber()),
          ],
          { concurrency: "unbounded" },
        ),
      );
      assert.isTrue(
        unwritable._tag === "Failure" &&
          unwritable.failure._tag === "TransportError" &&
          unwritable.failure.reason._tag === "Unserializable",
      );
      assert.strictEqual(written._tag, "Success");
      assert.deepStrictEqual(
        server.bodies[0].map((request: any) => request.method),
        ["eth_blockNumber"],
      );
    }),
  );

  it.effect("fails every call when the node refuses the batch", () =>
    Effect.gen(function* () {
      const { run } = against(
        () =>
          Effect.succeed(MockHttp.json(MockHttp.error({ id: null }, -32600, "Batch too large"))),
        { batch: {} },
      );
      const errors = yield* run(
        Effect.all([failure(Eth.blockNumber()), failure(Eth.chainId())], {
          concurrency: "unbounded",
        }),
      );
      assert.deepStrictEqual(
        errors.map((error) => error._tag === "RpcError" && error.reason._tag),
        ["InvalidRequest", "InvalidRequest"],
      );
    }),
  );

  it.effect("does not merge identical calls", () =>
    Effect.gen(function* () {
      const { server, run } = against(echoMethods, { batch: {} });
      yield* run(Effect.all([Eth.blockNumber(), Eth.blockNumber()], { concurrency: "unbounded" }));
      assert.strictEqual(server.bodies[0].length, 2);
    }),
  );
});
