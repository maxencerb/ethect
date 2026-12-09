import { inspect } from "node:util";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Logger, Metric, Redacted, Stream, Tracer } from "effect";
import { flow } from "effect/Function";
import { TestClock } from "effect/testing";
import { Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { chain } from "../harness/chains.ts";
import { marker } from "../harness/leaks.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { header, pusher, subscribable, until, watching } from "../harness/pushers.ts";

/**
 * Runs a program as an application that traces, logs and keeps metrics does, with a tracer
 * and a registry of its own. `metrics` are the series of the transports, each as
 * `id {attributes} count`, and `spans` the names of every span that began.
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
      Effect.tapCause((cause) => Effect.logError("The program failed", cause)),
      Effect.exit,
      Effect.provide(Logger.layer([Logger.map(Logger.formatJson, (line) => void logs.push(line))])),
      Effect.provideService(Tracer.Tracer, tracer),
      Effect.provideService(Metric.MetricRegistry, registry),
    );
    const snapshot = (yield* Metric.snapshot.pipe(
      Effect.provideService(Metric.MetricRegistry, registry),
    )).filter(({ id }) => id.startsWith("ethect_"));
    return {
      exit,
      spans: all.map((span) => span.name),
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

/** The attributes of each series. */
const about = (kind: string, transport: string) =>
  JSON.stringify({ kind, "chain.id": "1", transport });

/** The series of the subscriptions, those of the requests left aside. */
const pushing = (metrics: ReadonlyArray<string>) =>
  metrics.filter(
    (line) =>
      line.startsWith("ethect_transport_subscriptions") ||
      line.startsWith("ethect_transport_pushed"),
  );

/** Runs a program over chain 1, as `wrapped` gives it. */
const over = <R, Provided>(wrapped: Transport.Connected<R, Provided>) =>
  Effect.provide(Transport.layer(wrapped));

describe("Transport.measuredSubscriptions", () => {
  it.effect("counts each time a node takes a subscription, and what it pushes, by kind", () =>
    Effect.gen(function* () {
      const a = pusher("a");
      const seen = yield* watched(
        Effect.gen(function* () {
          const { subscribe } = yield* Transport.Subscriptions;
          const first = yield* watching;
          yield* until(() => a.subscribed() === 1);
          a.push(1);
          a.push(2);
          yield* until(() => first.seen.length === 2);
          // another subscription of the same kind is in the same series
          const second = yield* watching;
          yield* until(() => a.subscribed() === 2);
          a.push(3);
          yield* until(() => second.seen.length === 1);
          // and one of another kind in its own
          const logs: Array<unknown> = [];
          yield* subscribe(["logs", { topics: [] }]).pipe(
            Stream.runForEach((log) => Effect.sync(() => logs.push(log))),
            Effect.forkChild,
          );
          yield* until(() => a.subscribed() === 3);
          a.pushResult({ data: "0x" });
          yield* until(() => logs.length === 1);
        }).pipe(over(chain(1).pipe(a.connector, Transport.measuredSubscriptions))),
      );
      assert.deepStrictEqual(seen.metrics, [
        `ethect_transport_pushed ${about("logs", "custom")} 1`,
        `ethect_transport_pushed ${about("newHeads", "custom")} 3`,
        `ethect_transport_subscriptions ${about("logs", "custom")} 1`,
        `ethect_transport_subscriptions ${about("newHeads", "custom")} 2`,
      ]);
    }),
  );

  it.effect("counts a subscription again each time a lost connection is replaced", () =>
    Effect.gen(function* () {
      const a = pusher("a");
      const seen = yield* watched(
        Effect.gen(function* () {
          const { seen: heads } = yield* watching;
          yield* until(() => a.subscribed() === 1);
          a.push(1);
          yield* until(() => heads.length === 1);
          // a connection that lasted is replaced at once, and the subscription is made again
          yield* TestClock.adjust("5 seconds");
          a.socket.drop();
          yield* until(() => a.subscribed() === 2);
          a.push(2);
          yield* until(() => heads.length === 2);
          assert.strictEqual(a.socket.connections(), 2);
        }).pipe(over(chain(1).pipe(a.connector, Transport.measuredSubscriptions))),
      );
      assert.deepStrictEqual(seen.metrics, [
        `ethect_transport_pushed ${about("newHeads", "custom")} 2`,
        `ethect_transport_subscriptions ${about("newHeads", "custom")} 2`,
      ]);
    }),
  );

  it.effect("writes the kind of a subscription, and nothing else of its params", () =>
    Effect.gen(function* () {
      const a = pusher("a");
      const pool = `0x${"ab".repeat(20)}`;
      const topic = `0x${"cd".repeat(32)}`;
      const seen = yield* watched(
        Effect.gen(function* () {
          const { subscribe } = yield* Transport.Subscriptions;
          const items: Array<unknown> = [];
          const reading = (params: ReadonlyArray<unknown>) =>
            subscribe(params).pipe(
              Stream.runForEach((item) => Effect.sync(() => items.push(item))),
              Effect.forkChild,
            );
          yield* reading(["logs", { address: pool, topics: [topic] }]);
          yield* until(() => a.subscribed() === 1);
          a.pushResult({ address: pool, topics: [topic], data: "0x" });
          yield* until(() => items.length === 1);
          // a first param that is no name is not written
          yield* reading([{ address: pool }]);
          yield* until(() => a.subscribed() === 2);
          a.pushResult({ address: pool });
          yield* until(() => items.length === 2);
        }).pipe(over(chain(1).pipe(a.connector, Transport.measuredSubscriptions))),
      );
      assert.deepStrictEqual(seen.metrics, [
        `ethect_transport_pushed ${about("logs", "custom")} 1`,
        `ethect_transport_pushed ${about("unknown", "custom")} 1`,
        `ethect_transport_subscriptions ${about("logs", "custom")} 1`,
        `ethect_transport_subscriptions ${about("unknown", "custom")} 1`,
      ]);
      assert.notInclude(seen.metrics.join("\n").toLowerCase(), "ab".repeat(20));
      assert.notInclude(seen.metrics.join("\n").toLowerCase(), "cd".repeat(32));
    }),
  );

  it.effect("is asked for, and opens no span: a transport alone records none of it", () =>
    Effect.gen(function* () {
      const subscribed = (wrap: Transport.Wrap | undefined) => {
        const a = pusher("a");
        const connected = chain(1).pipe(a.connector);
        return watched(
          Effect.gen(function* () {
            const { seen } = yield* watching;
            yield* until(() => a.subscribed() === 1);
            a.push(1);
            yield* until(() => seen.length === 1);
          }).pipe(over(wrap === undefined ? connected : wrap(connected))),
        );
      };
      const alone = yield* subscribed(undefined);
      assert.deepStrictEqual(alone.metrics, []);
      // `Transport.measured` is of the requests: the call of the subscription, and no item
      const requests = yield* subscribed(Transport.measured);
      assert.deepStrictEqual(pushing(requests.metrics), []);
      assert.isTrue(requests.metrics.some((line) => line.includes(`"rpc.method":"eth_subscribe"`)));
      // and this one is of what is pushed: no request, and no span of its own
      const pushed = yield* subscribed(Transport.measuredSubscriptions);
      assert.deepStrictEqual(pushed.metrics, pushing(pushed.metrics));
      assert.lengthOf(pushed.metrics, 2);
      assert.deepStrictEqual(pushed.spans, alone.spans);
    }),
  );

  it.effect("does nothing on a transport that does not push", () =>
    Effect.gen(function* () {
      const web = MockHttp.make((body) =>
        Effect.succeed(
          MockHttp.json(MockHttp.result(body, body.method === "eth_chainId" ? "0x1" : "0x9")),
        ),
      );
      const seen = yield* watched(
        Eth.blockNumber().pipe(
          over(chain(1).pipe(Transport.http("https://a.example"), Transport.measuredSubscriptions)),
          Effect.provide(web.layer),
        ),
      );
      assert.deepStrictEqual(seen.metrics, []);
    }),
  );

  it.effect("around a fallback, counts each member that takes a subscription, as the whole", () =>
    Effect.gen(function* () {
      const [a, b] = [pusher("a"), pusher("b")];
      const seen = yield* watched(
        Effect.gen(function* () {
          const { seen: heads } = yield* watching;
          yield* until(() => a.subscribed() === 1);
          a.push(1);
          yield* until(() => heads.length === 1);
          a.lose();
          yield* until(() => b.subscribed() === 1);
          b.push(2);
          yield* until(() => heads.length === 2);
        }).pipe(
          over(
            chain(1).pipe(
              Transport.fallback([a.connector, b.connector]),
              Transport.measuredSubscriptions,
            ),
          ),
        ),
      );
      const whole = "fallback(custom, custom)";
      assert.deepStrictEqual(seen.metrics, [
        `ethect_transport_pushed ${about("newHeads", whole)} 2`,
        `ethect_transport_subscriptions ${about("newHeads", whole)} 2`,
      ]);
    }),
  );

  it.effect("around a member, counts what that node takes and pushes", () =>
    Effect.gen(function* () {
      const sockets = subscribable();
      const seen = yield* watched(
        Effect.gen(function* () {
          const { seen: heads } = yield* watching;
          // both members are connected with the layer, and the first one holds the subscription
          yield* until(() => sockets.opened[0]?.sent.includes("eth_subscribe") === true);
          sockets.opened[0]!.push(header(1));
          yield* until(() => heads.length === 1);
          assert.lengthOf(sockets.opened, 2);
        }).pipe(
          over(
            chain(1).pipe(
              Transport.fallback([
                flow(
                  Transport.webSocket("ws://a.example", { keepAlive: false }),
                  Transport.measuredSubscriptions,
                ),
                flow(
                  Transport.webSocket("ws://b.example", { keepAlive: false }),
                  Transport.measuredSubscriptions,
                ),
              ]),
            ),
          ),
          Effect.provide(sockets.layer),
        ),
      );
      // under the name of the member that holds the subscription: the second took none
      assert.deepStrictEqual(seen.metrics, [
        `ethect_transport_pushed ${about("newHeads", "a.example")} 1`,
        `ethect_transport_subscriptions ${about("newHeads", "a.example")} 1`,
      ]);
    }),
  );
});

describe("what Transport.measuredSubscriptions writes", () => {
  it.effect("is never a secret URL", () =>
    Effect.gen(function* () {
      const sockets = subscribable();
      const url = `ws://${marker}.node.test/v2/${marker}?apikey=${marker}`;
      const seen = yield* watched(
        Effect.gen(function* () {
          const { subscribe } = yield* Transport.Subscriptions;
          const items: Array<unknown> = [];
          yield* subscribe(["newHeads"]).pipe(
            Stream.runForEach((item) => Effect.sync(() => items.push(item))),
            Effect.forkChild,
          );
          yield* until(() => sockets.opened[0]?.sent.includes("eth_subscribe") === true);
          sockets.opened[0]!.push({ number: "0x1" });
          yield* until(() => items.length === 1);
          // and a call the node refuses, with its URL in what it answers
          yield* Eth.blockNumber();
        }).pipe(
          over(
            chain(1).pipe(
              Transport.webSocket(Redacted.make(url, { label: "mainnet" }), { keepAlive: false }),
              Transport.measuredSubscriptions,
            ),
          ),
          Effect.provide(sockets.layer),
        ),
      );
      assert.notInclude(seen.everything, marker);
      // and the test did look: the subscription was measured, and the program failed and logged
      assert.include(
        seen.metrics.join("\n"),
        `ethect_transport_subscriptions ${about("newHeads", "<redacted:mainnet>")} 1`,
      );
      assert.include(seen.everything, "The program failed");
    }),
  );
});
