import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option, Redacted, References, Tracer } from "effect";
import { HttpClient } from "effect/http";
import { Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import * as BrowserFetch from "../harness/browserFetch.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { alone } from "../harness/transports.ts";

const url = "https://node.test:8545/v2/k3y-S3cr3t?apikey=k3y-S3cr3t";

/** A node of one's own: it takes the trace headers. `sent` holds the headers of each request. */
const own = () =>
  BrowserFetch.make(
    (body) =>
      Array.isArray(body)
        ? body.map((each) => MockHttp.result(each, "0x1"))
        : MockHttp.result(body, "0x1"),
    ["content-type", "traceparent", "b3"],
  );

/** Runs a program over `connector`, and gives the spans it made, in the order they began. */
const traced = <A, E, R>(
  program: Effect.Effect<A, E, R>,
  connector: Transport.Connector<HttpClient.HttpClient>,
  node: { readonly layer: Layer.Layer<HttpClient.HttpClient> } = own(),
) =>
  Effect.gen(function* () {
    const spans: Array<Tracer.Span> = [];
    const native = yield* Tracer.Tracer;
    const tracer = Tracer.make({
      span: (options) => {
        const span = native.span(options);
        spans.push(span);
        return span;
      },
    });
    const exit = yield* program.pipe(
      Effect.provide(alone(connector).pipe(Layer.provide(node.layer))),
      Effect.provideService(Tracer.Tracer, tracer),
      Effect.exit,
    );
    return { exit, spans };
  });

const parentOf = (span: Tracer.Span) => Option.getOrUndefined(span.parent)?.spanId;
const named = (spans: ReadonlyArray<Tracer.Span>, name: string) =>
  spans.filter((span) => span.name === name);

describe("the span of an HTTP request", () => {
  it.effect("is in the one of its call, and says the host, the port and the status", () =>
    Effect.gen(function* () {
      const { spans } = yield* traced(Eth.chainId(), Transport.http(url));
      assert.deepStrictEqual(
        spans.map(({ name, kind }) => [name, kind]),
        [
          ["eth_chainId", "client"],
          ["POST", "client"],
        ],
      );
      const [call, request] = spans;
      assert.strictEqual(parentOf(request!), call!.spanId);
      assert.deepStrictEqual(Object.fromEntries(request!.attributes), {
        "http.request.method": "POST",
        "url.scheme": "https",
        "server.address": "node.test",
        "server.port": 8545,
        "http.response.status_code": 200,
      });
      // what the node answered is not kept by it
      const { status } = request!;
      assert.isTrue(
        status._tag === "Ended" &&
          status.exit._tag === "Success" &&
          status.exit.value === undefined,
      );
    }),
  );

  it.effect("of a secret URL, says its label and nothing of it", () =>
    Effect.gen(function* () {
      const secret = Redacted.make(url, { label: "mainnet" });
      const { spans } = yield* traced(Eth.chainId(), Transport.http(secret));
      assert.deepStrictEqual(Object.fromEntries(named(spans, "POST")[0]!.attributes), {
        "http.request.method": "POST",
        "server.address": "<redacted:mainnet>",
        "http.response.status_code": 200,
      });
    }),
  );

  it.effect("fails with an error status, even one whose answer is read", () =>
    Effect.gen(function* () {
      const node = MockHttp.make((body) =>
        Effect.succeed(MockHttp.json(MockHttp.result(body, "0x1"), 500)),
      );
      const { exit, spans } = yield* traced(Eth.chainId(), Transport.http(url), node);
      assert.strictEqual(exit._tag, "Success");
      const [request] = named(spans, "POST");
      assert.strictEqual(request!.attributes.get("error.type"), "500");
      assert.isTrue(request!.status._tag === "Ended" && request!.status.exit._tag === "Failure");
    }),
  );

  it.effect("fails with a request that has no answer", () =>
    Effect.gen(function* () {
      const nobody = MockHttp.make(() => Effect.fail(new TypeError("Failed to fetch")));
      const { spans } = yield* traced(Eth.chainId(), Transport.http(url), nobody);
      const [request] = named(spans, "POST");
      assert.isTrue(request!.status._tag === "Ended" && request!.status.exit._tag === "Failure");
      assert.isFalse(request!.attributes.has("http.response.status_code"));
    }),
  );

  const off = [
    ["tracing is off", Effect.provideService(References.TracerEnabled, false)],
    ["propagation is off", Effect.provideService(Tracer.DisablePropagation, true)],
    [
      "the client is told to make none",
      Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    ],
  ] as const;

  it.effect.each(off)("is not made when %s, and no trace is sent", ([, without]) =>
    Effect.gen(function* () {
      const node = own();
      const { exit, spans } = yield* traced(
        without(Eth.chainId()),
        Transport.http(url, { traceHeaders: true }),
        node,
      );
      assert.strictEqual(exit._tag, "Success");
      assert.lengthOf(named(spans, "POST"), 0);
      assert.deepStrictEqual(node.sent, [{ "content-type": "application/json" }]);
    }),
  );
});

describe("the trace a request carries, with traceHeaders", () => {
  const headers = (span: Tracer.Span) => `00-${span.traceId}-${span.spanId}-01`;

  it.effect.each([
    ["a URL", Transport.http(url, { traceHeaders: true })],
    ["a secret URL", Transport.http(Redacted.make(url), { traceHeaders: true })],
    ["calls in a batch", Transport.http(url, { traceHeaders: true, batch: {} })],
  ] as const)("names the span of the request: %s", ([, connector]) =>
    Effect.gen(function* () {
      const node = own();
      const { spans } = yield* traced(
        Eth.chainId().pipe(Effect.withSpan("a click")),
        connector,
        node,
      );
      const [request] = named(spans, "POST");
      assert.strictEqual(node.sent[0]!["traceparent"], headers(request!));
      assert.include(node.sent[0]!["b3"], request!.spanId);
      assert.strictEqual(request!.traceId, named(spans, "a click")[0]!.traceId);
    }),
  );

  it.effect("through a wrap that measures, too", () =>
    Effect.gen(function* () {
      const node = own();
      const measured = (chain: Parameters<Transport.Connector>[0]) =>
        Transport.measured(Transport.http(url, { traceHeaders: true })(chain));
      const { spans } = yield* traced(Eth.chainId(), measured, node);
      const [request] = named(spans, "POST");
      assert.strictEqual(node.sent[0]!["traceparent"], headers(request!));
      assert.strictEqual(
        parentOf(request!),
        spans.find(({ name }) => name === "transport eth_chainId")?.spanId,
      );
    }),
  );

  it.effect("is there for a request made with no span around it", () =>
    Effect.gen(function* () {
      const node = own();
      const { spans } = yield* traced(
        Transport.Transport.use((transport) => transport.request("eth_chainId", [])),
        Transport.http(url, { traceHeaders: true }),
        node,
      );
      assert.deepStrictEqual(
        node.sent.map(({ traceparent }) => traceparent),
        spans.map(headers),
      );
    }),
  );

  it.effect("is the one of the first call of a batch", () =>
    Effect.gen(function* () {
      const node = own();
      const { spans } = yield* traced(
        Effect.all(
          [
            Eth.chainId().pipe(Effect.withSpan("first", { root: true })),
            Eth.chainId().pipe(Effect.withSpan("second", { root: true })),
          ],
          { concurrency: "unbounded" },
        ),
        Transport.http(url, { traceHeaders: true, batch: {} }),
        node,
      );
      assert.lengthOf(node.sent, 1);
      assert.include(node.sent[0]!["traceparent"], named(spans, "first")[0]!.traceId);
    }),
  );

  it.effect("is not sent by default, whatever the client is told", () =>
    Effect.gen(function* () {
      const node = own();
      yield* traced(
        Eth.chainId().pipe(Effect.provideService(HttpClient.TracerPropagationEnabled, true)),
        Transport.http(url),
        node,
      );
      assert.deepStrictEqual(node.sent, [{ "content-type": "application/json" }]);
    }),
  );
});
