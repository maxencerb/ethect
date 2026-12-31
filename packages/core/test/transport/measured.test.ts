import { inspect } from "node:util";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer, Logger, Metric, Option, Redacted, Tracer } from "effect";
import { flow } from "effect/Function";
import { TestClock } from "effect/testing";
import { Address, RpcError, Transport, TransportError } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { askedOnce } from "../harness/askedOnce.ts";
import { chain } from "../harness/chains.ts";
import { dateSet, ways } from "../harness/dateSet.ts";
import { marker } from "../harness/leaks.ts";
import * as MockFetch from "../harness/mockFetch.ts";
import * as MockHttp from "../harness/mockHttp.ts";

const hex = (value: number) => `0x${value.toString(16)}`;

/** A node of a test, on chain 1. It answers `eth_chainId` at once, and the rest as told. */
interface Node {
  /** What every call but `eth_chainId` does. */
  answers: Effect.Effect<unknown, Transport.Error>;
  readonly connector: Transport.Connector;
}

const node = (height: number): Node => {
  const self: Node = {
    answers: Effect.succeed(hex(height)),
    connector: Transport.fromLayer(
      Layer.succeed(Transport.Transport)({
        request: (method) =>
          Effect.suspend(() => (method === "eth_chainId" ? Effect.succeed("0x1") : self.answers)),
      }),
    ),
  };
  return self;
};

/**
 * The HTTP nodes of a test, told apart by their host: each answers `eth_chainId` with chain 1,
 * and every other call with what `answer` gives for its host. A status is how one fails.
 */
const web = (answer: (host: string) => string | { readonly status: number }) =>
  MockFetch.make((request) =>
    Effect.sync(() => {
      const body = JSON.parse(request.body);
      const answered = body.method === "eth_chainId" ? "0x1" : answer(new URL(request.url).host);
      return typeof answered === "string"
        ? MockHttp.json(MockHttp.result(body, answered))
        : new Response("", answered);
    }),
  );

const reverted = RpcError.fromWire({ code: 3, message: "execution reverted" });
const down = new TransportError.TransportError({
  reason: { _tag: "Unreachable" },
  message: "The node cannot be reached",
});

/** A span `Transport.measured` recorded, as a test reads it. */
interface Recorded {
  readonly name: string;
  readonly kind: string;
  readonly attributes: Record<string, unknown>;
  /** The span it is in. */
  readonly parent: string | undefined;
}

/**
 * Runs a program as an application that traces, logs and keeps metrics does, with a tracer
 * and a registry of its own. `spans` are those of `Transport.measured`, in the order they
 * began; `metrics` are its series, each as `id {attributes} count`. A request is sent once.
 */
const watched = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const all: Array<Tracer.Span> = [];
    const logs: Array<string> = [];
    const native = yield* Tracer.Tracer;
    const tracer = Tracer.make({
      span: (options) => {
        const span = native.span(options);
        all.push(span);
        return span;
      },
    });
    const registry: Metric.MetricRegistry = new Map();
    const exit = yield* program.pipe(
      askedOnce,
      Effect.tapCause((cause) => Effect.logError("The program failed", cause)),
      Effect.exit,
      Effect.provide(Logger.layer([Logger.map(Logger.formatJson, (line) => void logs.push(line))])),
      Effect.provideService(Tracer.Tracer, tracer),
      Effect.provideService(Metric.MetricRegistry, registry),
    );
    const snapshot = (yield* Metric.snapshot.pipe(
      Effect.provideService(Metric.MetricRegistry, registry),
    )).filter(({ id }) => id.startsWith("ethect_"));
    const spans = all
      .filter((span) => span.attributes.has("rpc.method"))
      .map((span): Recorded => ({
        name: span.name,
        kind: span.kind,
        attributes: Object.fromEntries(span.attributes),
        parent: parentName(span),
      }));
    return {
      exit,
      spans,
      snapshot,
      metrics: snapshot
        .map(
          ({ id, attributes, state }) =>
            `${id} ${JSON.stringify(attributes)} ${(state as { count: number }).count}`,
        )
        .sort(),
      /** All that was recorded and logged, written in full. */
      everything: [
        inspect(all, { depth: Infinity, showHidden: true }),
        inspect(snapshot, { depth: Infinity, showHidden: true }),
        logs.join("\n"),
      ].join("\n"),
    };
  });

const parentName = (span: Tracer.Span) =>
  Option.match(span.parent, {
    onNone: () => undefined,
    onSome: (parent) => (parent._tag === "Span" ? parent.name : undefined),
  });

type Outcome = "ok" | "failure" | "interrupted";

/** The attributes of each series: how a request ended, and for a timer its unit too. */
const about = (method: string, transport: string, more: Record<string, string> = {}) =>
  JSON.stringify({ "rpc.method": method, "chain.id": "1", transport, ...more });
const counted = (method: string, transport: string, outcome: Outcome = "ok") =>
  about(method, transport, { outcome });
const timed = (method: string, transport: string, outcome: Outcome = "ok") =>
  JSON.stringify({
    time_unit: "milliseconds",
    "rpc.method": method,
    "chain.id": "1",
    transport,
    outcome,
  });

/** The series of one method, the check of the layer left aside. */
const of = (method: string, metrics: ReadonlyArray<string>) =>
  metrics.filter((line) => line.includes(`"rpc.method":"${method}"`));

describe("Transport.measured", () => {
  it.effect("records a span for each request, named `transport` and its method", () =>
    Effect.gen(function* () {
      const a = node(7);
      const seen = yield* watched(
        Eth.blockNumber().pipe(
          Effect.withSpan("mine"),
          Effect.provide(Transport.layer(chain(1).pipe(a.connector, Transport.measured))),
        ),
      );
      assert.deepStrictEqual(seen.spans, [
        // the check of the layer is a request like another
        {
          name: "transport eth_chainId",
          kind: "client",
          attributes: { "rpc.method": "eth_chainId", "chain.id": "1", transport: "custom" },
          parent: "eth_chainId",
        },
        // the span of the transport is in the span of the call, which is named by the method
        // alone, and is in the caller's
        {
          name: "transport eth_blockNumber",
          kind: "client",
          attributes: { "rpc.method": "eth_blockNumber", "chain.id": "1", transport: "custom" },
          parent: "eth_blockNumber",
        },
      ]);
    }),
  );

  it.effect("counts each request, and how long it took", () =>
    Effect.gen(function* () {
      const a = node(7);
      a.answers = Effect.delay(Effect.succeed(hex(7)), "250 millis");
      const seen = yield* watched(
        Effect.gen(function* () {
          const first = yield* Effect.forkChild(Eth.blockNumber());
          yield* TestClock.adjust("250 millis");
          assert.strictEqual(yield* Fiber.join(first), 7n);
          const second = yield* Effect.forkChild(Eth.blockNumber());
          yield* TestClock.adjust("250 millis");
          assert.strictEqual(yield* Fiber.join(second), 7n);
        }).pipe(Effect.provide(Transport.layer(chain(1).pipe(a.connector, Transport.measured)))),
      );
      assert.deepStrictEqual(seen.metrics, [
        `ethect_transport_duration ${timed("eth_blockNumber", "custom")} 2`,
        `ethect_transport_duration ${timed("eth_chainId", "custom")} 1`,
        `ethect_transport_requests ${counted("eth_blockNumber", "custom")} 2`,
        `ethect_transport_requests ${counted("eth_chainId", "custom")} 1`,
      ]);
      const duration = seen.snapshot.find(
        ({ id, attributes }) =>
          id === "ethect_transport_duration" && attributes?.["rpc.method"] === "eth_blockNumber",
      );
      const { count, sum, min, max } = duration!.state as Metric.HistogramState;
      assert.deepStrictEqual({ count, sum, min, max }, { count: 2, sum: 500, min: 250, max: 250 });
    }),
  );

  it.effect("a method counts 64 codes apart, and the others together", () =>
    Effect.gen(function* () {
      const a = node(7);
      const seen = yield* watched(
        Effect.gen(function* () {
          for (let code = 0; code < 100; code++) {
            a.answers = Effect.fail(RpcError.fromWire({ code, message: "refused" }));
            yield* Effect.flip(Eth.blockNumber());
          }
          // one that has its own keeps it
          a.answers = Effect.fail(reverted);
          yield* Effect.flip(Eth.blockNumber());
        }).pipe(Effect.provide(Transport.layer(chain(1).pipe(a.connector, Transport.measured)))),
      );
      const failures = seen.metrics.filter((line) => line.startsWith("ethect_transport_failures"));
      assert.lengthOf(failures, 65);
      const code = (said: string, count: number) =>
        `ethect_transport_failures ${about("eth_blockNumber", "custom", { error: "RpcError", "error.code": said })} ${count}`;
      assert.include(failures, code("3", 2));
      assert.include(failures, code("63", 1));
      assert.include(failures, code("other", 36));
      // the span says the code, whatever it is
      assert.strictEqual(seen.spans.at(-2)?.attributes["error.code"], "99");
    }),
  );

  it.effect("counts a failure with what failed, and the code of a node's error", () =>
    Effect.gen(function* () {
      const a = node(7);
      const seen = yield* watched(
        Effect.gen(function* () {
          a.answers = Effect.fail(reverted);
          assert.strictEqual((yield* Effect.flip(Eth.blockNumber()))._tag, "RpcError");
          a.answers = Effect.fail(down);
          assert.strictEqual((yield* Effect.flip(Eth.gasPrice()))._tag, "TransportError");
        }).pipe(Effect.provide(Transport.layer(chain(1).pipe(a.connector, Transport.measured)))),
      );
      assert.deepStrictEqual(of("eth_blockNumber", seen.metrics), [
        `ethect_transport_duration ${timed("eth_blockNumber", "custom", "failure")} 1`,
        `ethect_transport_failures ${about("eth_blockNumber", "custom", { error: "RpcError", "error.code": "3" })} 1`,
        `ethect_transport_requests ${counted("eth_blockNumber", "custom", "failure")} 1`,
      ]);
      assert.deepStrictEqual(of("eth_gasPrice", seen.metrics), [
        `ethect_transport_duration ${timed("eth_gasPrice", "custom", "failure")} 1`,
        `ethect_transport_failures ${about("eth_gasPrice", "custom", { error: "TransportError" })} 1`,
        `ethect_transport_requests ${counted("eth_gasPrice", "custom", "failure")} 1`,
      ]);
      // nothing failed for the check of the chain
      assert.deepStrictEqual(of("eth_chainId", seen.metrics), [
        `ethect_transport_duration ${timed("eth_chainId", "custom")} 1`,
        `ethect_transport_requests ${counted("eth_chainId", "custom")} 1`,
      ]);
      // and the span says the same
      assert.deepStrictEqual(
        seen.spans.map(({ attributes }) => attributes),
        [
          { "rpc.method": "eth_chainId", "chain.id": "1", transport: "custom" },
          {
            "rpc.method": "eth_blockNumber",
            "chain.id": "1",
            transport: "custom",
            error: "RpcError",
            "error.code": "3",
          },
          {
            "rpc.method": "eth_gasPrice",
            "chain.id": "1",
            transport: "custom",
            error: "TransportError",
          },
        ],
      );
    }),
  );

  for (const [name, millis] of ways) {
    it.effect(`measures the time that went by, when the date is set ${name} meanwhile`, () =>
      Effect.gen(function* () {
        const date = yield* dateSet;
        const a = node(7);
        a.answers = Effect.andThen(date.by(millis), Effect.as(Effect.sleep("3 seconds"), "0x7"));
        const seen = yield* watched(
          Effect.gen(function* () {
            const asked = yield* Effect.forkChild(Eth.blockNumber());
            yield* TestClock.adjust("3 seconds");
            yield* Fiber.join(asked);
          }).pipe(Effect.provide(Transport.layer(chain(1).pipe(a.connector, Transport.measured)))),
        ).pipe(date.provide);
        const duration = seen.snapshot.find(
          ({ id, attributes }) =>
            id === "ethect_transport_duration" && attributes?.["rpc.method"] === "eth_blockNumber",
        );
        assert.strictEqual((duration!.state as Metric.HistogramState).sum, 3000);
      }),
    );
  }

  it.effect(
    "counts a request that was given up as interrupted: it neither answered nor failed",
    () =>
      Effect.gen(function* () {
        const a = node(7);
        a.answers = Effect.never;
        const seen = yield* watched(
          Effect.gen(function* () {
            const asked = yield* Effect.forkChild(Eth.blockNumber());
            yield* TestClock.adjust("3 seconds");
            yield* Fiber.interrupt(asked);
          }).pipe(Effect.provide(Transport.layer(chain(1).pipe(a.connector, Transport.measured)))),
        );
        // in `requests` and `duration`, under an outcome of its own, and not in `failures`
        assert.deepStrictEqual(of("eth_blockNumber", seen.metrics), [
          `ethect_transport_duration ${timed("eth_blockNumber", "custom", "interrupted")} 1`,
          `ethect_transport_requests ${counted("eth_blockNumber", "custom", "interrupted")} 1`,
        ]);
        const duration = seen.snapshot.find(
          ({ id, attributes }) =>
            id === "ethect_transport_duration" && attributes?.["rpc.method"] === "eth_blockNumber",
        );
        assert.strictEqual((duration!.state as Metric.HistogramState).sum, 3000);
        assert.deepStrictEqual(seen.spans[1]!.attributes, {
          "rpc.method": "eth_blockNumber",
          "chain.id": "1",
          transport: "custom",
        });
      }),
  );

  it.effect("counts each outcome apart: answered, failed and given up, for one method", () =>
    Effect.gen(function* () {
      const a = node(7);
      const seen = yield* watched(
        Effect.gen(function* () {
          yield* Eth.blockNumber();
          yield* Eth.blockNumber();
          a.answers = Effect.fail(down);
          yield* Effect.flip(Eth.blockNumber());
          a.answers = Effect.never;
          yield* Effect.timeoutOption(Eth.blockNumber(), "1 second").pipe(
            Effect.forkChild,
            Effect.tap(() => TestClock.adjust("1 second")),
            Effect.flatMap(Fiber.join),
          );
        }).pipe(Effect.provide(Transport.layer(chain(1).pipe(a.connector, Transport.measured)))),
      );
      assert.deepStrictEqual(of("eth_blockNumber", seen.metrics), [
        `ethect_transport_duration ${timed("eth_blockNumber", "custom", "failure")} 1`,
        `ethect_transport_duration ${timed("eth_blockNumber", "custom", "interrupted")} 1`,
        `ethect_transport_duration ${timed("eth_blockNumber", "custom", "ok")} 2`,
        `ethect_transport_failures ${about("eth_blockNumber", "custom", { error: "TransportError" })} 1`,
        `ethect_transport_requests ${counted("eth_blockNumber", "custom", "failure")} 1`,
        `ethect_transport_requests ${counted("eth_blockNumber", "custom", "interrupted")} 1`,
        `ethect_transport_requests ${counted("eth_blockNumber", "custom", "ok")} 2`,
      ]);
    }),
  );

  it.effect("counts a transport that dies as a failure, named `Defect`", () =>
    Effect.gen(function* () {
      const a = node(7);
      a.answers = Effect.die(new Error("a bug in a transport"));
      const seen = yield* watched(
        Eth.blockNumber().pipe(
          Effect.provide(Transport.layer(chain(1).pipe(a.connector, Transport.measured))),
        ),
      );
      assert.isTrue(Exit.hasDies(seen.exit));
      assert.deepStrictEqual(of("eth_blockNumber", seen.metrics), [
        `ethect_transport_duration ${timed("eth_blockNumber", "custom", "failure")} 1`,
        `ethect_transport_failures ${about("eth_blockNumber", "custom", { error: "Defect" })} 1`,
        `ethect_transport_requests ${counted("eth_blockNumber", "custom", "failure")} 1`,
      ]);
    }),
  );

  it.effect("counts into the registry, and with the attributes, of whoever asks", () =>
    Effect.gen(function* () {
      const a = node(7);
      // one transport, built once: what it keeps for a method serves every program that asks
      const context = yield* Layer.build(
        Transport.layer(chain(1).pipe(a.connector, Transport.measured)),
      );
      const asked = (registry: Metric.MetricRegistry) =>
        Eth.blockNumber().pipe(
          Effect.provide(context),
          Effect.provideService(Metric.MetricRegistry, registry),
        );
      const counts = (registry: Metric.MetricRegistry) =>
        Metric.snapshot.pipe(
          Effect.provideService(Metric.MetricRegistry, registry),
          Effect.map((series) =>
            series
              .filter(
                ({ id, attributes }) =>
                  id === "ethect_transport_requests" &&
                  attributes?.["rpc.method"] === "eth_blockNumber",
              )
              .map(
                ({ attributes, state }) =>
                  `${attributes?.["tenant"] ?? "-"} ${(state as { count: number }).count}`,
              )
              .sort(),
          ),
        );
      const one: Metric.MetricRegistry = new Map();
      const two: Metric.MetricRegistry = new Map();
      yield* asked(one);
      yield* asked(two);
      yield* asked(two);
      yield* asked(two).pipe(
        Effect.provideService(Metric.CurrentMetricAttributes, { tenant: "b" }),
      );
      assert.deepStrictEqual(yield* counts(one), ["- 1"]);
      assert.deepStrictEqual(yield* counts(two), ["- 2", "b 1"]);
    }).pipe(Effect.scoped),
  );

  it.effect("is asked for: a transport alone records none of it", () =>
    Effect.gen(function* () {
      const a = node(7);
      const seen = yield* watched(
        Eth.blockNumber().pipe(Effect.provide(Transport.layer(chain(1).pipe(a.connector)))),
      );
      assert.deepStrictEqual(seen.spans, []);
      assert.deepStrictEqual(seen.metrics, []);
    }),
  );

  it.effect("around a member of a fallback, measures each node that was asked", () =>
    Effect.gen(function* () {
      const nodes = web((host) => (host === "a.example" ? { status: 500 } : "0x7"));
      const seen = yield* watched(
        Eth.blockNumber().pipe(
          Effect.provide(
            Transport.layer(
              chain(1).pipe(
                Transport.fallback([
                  flow(Transport.http("https://a.example"), Transport.measured),
                  flow(Transport.http("https://b.example"), Transport.measured),
                ]),
              ),
            ),
          ),
          Effect.provide(nodes),
        ),
      );
      assert.deepStrictEqual(of("eth_blockNumber", seen.metrics), [
        `ethect_transport_duration ${timed("eth_blockNumber", "a.example", "failure")} 1`,
        `ethect_transport_duration ${timed("eth_blockNumber", "b.example")} 1`,
        `ethect_transport_failures ${about("eth_blockNumber", "a.example", { error: "TransportError" })} 1`,
        `ethect_transport_requests ${counted("eth_blockNumber", "a.example", "failure")} 1`,
        `ethect_transport_requests ${counted("eth_blockNumber", "b.example")} 1`,
      ]);
      // both are in the span of the one call the program made
      assert.deepStrictEqual(
        seen.spans
          .filter(({ name }) => name === "transport eth_blockNumber")
          .map(({ attributes, parent }) => [attributes.transport, parent]),
        [
          ["a.example", "eth_blockNumber"],
          ["b.example", "eth_blockNumber"],
        ],
      );
    }),
  );

  it.effect("around a fallback, measures each request of the program once", () =>
    Effect.gen(function* () {
      const nodes = web((host) => (host === "a.example" ? { status: 500 } : "0x7"));
      const seen = yield* watched(
        Eth.blockNumber().pipe(
          Effect.provide(
            Transport.layer(
              chain(1).pipe(
                Transport.fallback([
                  Transport.http("https://a.example"),
                  Transport.http("https://b.example"),
                ]),
                Transport.measured,
              ),
            ),
          ),
          Effect.provide(nodes),
        ),
      );
      const merged = "fallback(a.example, b.example)";
      assert.deepStrictEqual(of("eth_blockNumber", seen.metrics), [
        `ethect_transport_duration ${timed("eth_blockNumber", merged)} 1`,
        `ethect_transport_requests ${counted("eth_blockNumber", merged)} 1`,
      ]);
    }),
  );
});

describe("what Transport.measured writes", () => {
  // The key is everywhere a provider may put one: the host, the path and the query.
  const host = `${marker}.node.test`;
  const path = `/v2/${marker}?apikey=${marker}`;

  it.effect("is never a secret URL, whatever fails", () =>
    Effect.gen(function* () {
      const secret = Redacted.make(`https://${host}:8545${path}`, { label: "mainnet" });
      // the node repeats the URL it was asked, as servers do
      const refusing = MockHttp.make((body) =>
        Effect.succeed(
          body.method === "eth_chainId"
            ? MockHttp.json(MockHttp.result(body, "0x1"))
            : new Response(`Cannot POST ${path} at ${host}`, { status: 500 }),
        ),
      );
      const seen = yield* watched(
        Eth.blockNumber().pipe(
          Effect.provide(
            Transport.layer(chain(1).pipe(Transport.http(secret), Transport.measured)),
          ),
          Effect.provide(refusing.layer),
        ),
      );
      assert.notInclude(seen.everything, marker);
      // and the test did look: the request was measured, failed and logged
      assert.deepStrictEqual(of("eth_blockNumber", seen.metrics), [
        `ethect_transport_duration ${timed("eth_blockNumber", "<redacted:mainnet>", "failure")} 1`,
        `ethect_transport_failures ${about("eth_blockNumber", "<redacted:mainnet>", { error: "TransportError" })} 1`,
        `ethect_transport_requests ${counted("eth_blockNumber", "<redacted:mainnet>", "failure")} 1`,
      ]);
      assert.include(seen.everything, "The program failed");
    }),
  );

  it.effect("is the host of a URL and nothing else of it, and no param", () =>
    Effect.gen(function* () {
      const holder = Address.makeUnsafe(`0x${"ab".repeat(20)}`);
      const answering = MockHttp.make((body) =>
        Effect.succeed(
          MockHttp.json(MockHttp.result(body, body.method === "eth_chainId" ? "0x1" : "0x7")),
        ),
      );
      const seen = yield* watched(
        Eth.getBalance(holder, "latest").pipe(
          Effect.provide(
            Transport.layer(
              chain(1).pipe(Transport.http(`https://node.test:8545${path}`), Transport.measured),
            ),
          ),
          Effect.provide(answering.layer),
        ),
      );
      const wrote = `${inspect(seen.spans, { depth: Infinity })}\n${seen.metrics.join("\n")}`;
      assert.include(wrote, "node.test:8545");
      assert.notInclude(wrote, marker);
      assert.notInclude(wrote.toLowerCase(), "ab".repeat(20));
      assert.notInclude(wrote, "latest");
      assert.deepStrictEqual(seen.spans[1]!.attributes, {
        "rpc.method": "eth_getBalance",
        "chain.id": "1",
        transport: "node.test:8545",
      });
    }),
  );
});
