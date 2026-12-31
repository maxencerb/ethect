import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { Socket } from "effect/socket";
import { Eip1193, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { MockProvider } from "../../src/testing.ts";
import { askedOnce } from "../harness/askedOnce.ts";
import { chain } from "../harness/chains.ts";
import * as MockFetch from "../harness/mockFetch.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import * as MockSocket from "../harness/mockSocket.ts";

/** A node over HTTP that says its chain, and answers the rest as told. */
const http = (
  answer: (body: any) => Effect.Effect<Response, unknown>,
  options?: Transport.HttpOptions,
) =>
  Transport.bare(chain(1).pipe(Transport.http("https://node.test", options))).pipe(
    Layer.provide(
      MockHttp.make((body) =>
        body.method === "eth_chainId"
          ? Effect.succeed(MockHttp.json(MockHttp.result(body, "0x1")))
          : answer(body),
      ).layer,
    ),
  );

/** Several nodes on chain 1: those that `answers` leaves out are silent. */
const nodes = (answers: (host: string) => boolean) =>
  MockFetch.make(({ body, url }) =>
    answers(new URL(url).host)
      ? Effect.sync(() => MockHttp.json(MockHttp.result(JSON.parse(body), "0x1")))
      : Effect.never,
  );

/** A WebSocket to a node that says its chain and nothing else, or that never opens. */
class Silent extends EventTarget {
  readyState = 0;
  constructor(opens: boolean) {
    super();
    if (!opens) return;
    queueMicrotask(() => {
      this.readyState = 1;
      this.dispatchEvent(new Event("open"));
    });
  }
  send(text: string) {
    const message = JSON.parse(text);
    if (message.method !== "eth_chainId") return;
    const data = JSON.stringify(MockHttp.result(message, "0x1"));
    queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data })));
  }
  close() {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code: 1000, reason: "" }));
  }
}

const webSocket = (opens: boolean, options?: Transport.SocketOptions) =>
  Transport.bare(
    chain(1).pipe(Transport.webSocket("wss://node.test/k3y", { keepAlive: false, ...options })),
  ).pipe(
    Layer.provide(
      Layer.succeed(Socket.WebSocketConstructor)(
        () => new Silent(opens) as unknown as globalThis.WebSocket,
      ),
    ),
  );

/** How a program ended on the clock of the test, `after` this long: `undefined` when it has not. */
const ended = <A, E, R>(
  program: Effect.Effect<A, E, R>,
  after: Parameters<typeof TestClock.adjust>[0],
) =>
  Effect.gen(function* () {
    const running = yield* Effect.forkChild(Effect.exit(program));
    yield* TestClock.adjust(after);
    const exit = running.pollUnsafe();
    yield* Fiber.interrupt(running);
    return exit === undefined || Exit.isFailure(exit) ? undefined : exit.value;
  });

const messageOf = (exit: Exit.Exit<unknown, unknown> | undefined) => {
  if (exit === undefined || Exit.isSuccess(exit)) return [];
  const [reason] = exit.cause.reasons;
  const error = (reason as { readonly error: Transport.Error }).error;
  return [error.reason._tag, error.message];
};

const late = (where: string, time = "30s") => [
  "Timeout",
  `${where} did not answer eth_blockNumber within ${time}`,
];

describe("the timeout of a transport", () => {
  const wrap = Transport.wrap({ request: (request, next) => next(request) });
  const lateToSay = (time: string) => [
    "Timeout",
    `node.test did not answer eth_chainId within ${time}`,
  ];

  it.effect("is the time a node has when nothing is said, over HTTP, a WebSocket and IPC", () =>
    Effect.gen(function* () {
      const node = MockSocket.make((message) =>
        message.method === "eth_chainId" ? MockHttp.result(message, "0x1") : undefined,
      );
      const options = { timeout: "10 seconds" } as const;
      const ipc = Transport.bare(chain(1).pipe(Transport.ipc(options)));
      for (const [layer, where] of [
        [http(() => Effect.never, options), "node.test"],
        [webSocket(true, options), "node.test"],
        [ipc.pipe(Layer.provide(node.layer)), "The node"],
      ] as const) {
        const reading = Eth.blockNumber().pipe(Effect.provide(layer));
        assert.strictEqual(yield* ended(reading, "9 seconds"), undefined);
        assert.deepStrictEqual(messageOf(yield* ended(reading, "10 seconds")), late(where, "10s"));
      }
    }),
  );

  it.effect("holds for the question of its chain, shorter or longer than 30 seconds", () =>
    Effect.gen(function* () {
      for (const [timeout, before, time] of [
        ["10 seconds", "9 seconds", "10s"],
        ["2 minutes", "119 seconds", "2m"],
      ] as const) {
        const node = chain(1).pipe(Transport.http("https://node.test", { timeout }));
        for (const given of [node, node.pipe(wrap)]) {
          // what sends waits for the chain: the question is all the node is asked
          const asking: ReadonlyArray<Effect.Effect<unknown, unknown, Transport.Transport>> = [
            Eth.chainId(),
            Eth.sendRawTransaction("0x02"),
          ];
          for (const asked of asking) {
            const program = asked.pipe(
              Effect.provide(Transport.bare(given)),
              Effect.provide(nodes(() => false)),
            );
            assert.strictEqual(yield* ended(program, before), undefined);
            assert.deepStrictEqual(messageOf(yield* ended(program, timeout)), lateToSay(time));
          }
        }
      }
    }),
  );

  it.effect("the reference comes before it, for the call it is provided to", () =>
    Effect.gen(function* () {
      const layer = http(() => Effect.never, { timeout: "10 seconds" });
      const reading = (time: "30 seconds" | "2 seconds") =>
        Eth.blockNumber().pipe(
          Effect.provideService(Transport.Timeout, time),
          Effect.provide(layer),
        );
      assert.strictEqual(yield* ended(reading("30 seconds"), "29 seconds"), undefined);
      assert.deepStrictEqual(
        messageOf(yield* ended(reading("30 seconds"), "30 seconds")),
        late("node.test"),
      );
      assert.deepStrictEqual(
        messageOf(yield* ended(reading("2 seconds"), "2 seconds")),
        late("node.test", "2s"),
      );
    }),
  );

  it.effect("each member of a fallback has its own", () =>
    Effect.gen(function* () {
      const members = [
        Transport.http("https://silent.test", { timeout: "2 seconds" }),
        Transport.http("https://other.test"),
      ];
      const layer = Transport.bare(chain(1).pipe(Transport.fallback(members))).pipe(
        Layer.provide(nodes((host) => host === "other.test")),
      );
      const reading = Eth.blockNumber().pipe(Effect.provide(layer));
      assert.strictEqual(yield* ended(reading, "1 second"), undefined);
      assert.deepStrictEqual(yield* ended(reading, "2 seconds"), Exit.succeed(1n));
    }),
  );

  it.effect("a member that says more than 30 seconds has them for the question of its chain", () =>
    Effect.gen(function* () {
      const slow = Transport.http("https://slow.test", { timeout: "2 minutes" });
      const node = MockHttp.make((body) =>
        Effect.succeed(MockHttp.json(MockHttp.result(body, "0x1"))).pipe(
          Effect.delay(body.method === "eth_chainId" ? "1 minute" : 0),
        ),
      );
      const reading = Eth.blockNumber().pipe(
        Effect.provide(Transport.bare(chain(1).pipe(Transport.fallback([slow])))),
        Effect.provide(node.layer),
      );
      assert.strictEqual(yield* ended(reading, "59 seconds"), undefined);
      assert.deepStrictEqual(yield* ended(reading, "1 minute"), Exit.succeed(1n));
    }),
  );
});

describe("Transport.Timeout", () => {
  it.effect("a node has 30 seconds to answer, and is not asked again", () =>
    Effect.gen(function* () {
      let asked = 0;
      const silent = http(() =>
        Effect.andThen(
          Effect.sync(() => asked++),
          Effect.never,
        ),
      );
      const reading = Eth.blockNumber().pipe(Effect.provide(silent));
      assert.strictEqual(yield* ended(reading, "29 seconds"), undefined);
      asked = 0;
      assert.deepStrictEqual(messageOf(yield* ended(reading, "30 seconds")), late("node.test"));
      assert.strictEqual(asked, 1);
    }),
  );

  it.effect.each([
    ["a word", "soon" as "1 second"],
    ["a number that is none", Number.NaN],
  ] as const)("a time that cannot be read is the 30 seconds: %s", ([, time]) =>
    Effect.gen(function* () {
      const reading = Eth.blockNumber().pipe(
        Effect.provideService(Transport.Timeout, time),
        Effect.provide(http(() => Effect.never)),
      );
      assert.strictEqual(yield* ended(reading, "29 seconds"), undefined);
      assert.deepStrictEqual(messageOf(yield* ended(reading, "30 seconds")), late("node.test"));
    }),
  );

  it.effect("the time is for the whole answer: one whose body does not end is late", () =>
    Effect.gen(function* () {
      const slow = http(() =>
        Effect.sync(
          () =>
            new Response(
              new ReadableStream({
                start: (controller) => controller.enqueue(new TextEncoder().encode('{"id":')),
              }),
            ),
        ),
      );
      const reading = Eth.blockNumber().pipe(Effect.provide(slow));
      assert.deepStrictEqual(messageOf(yield* ended(reading, "30 seconds")), late("node.test"));
    }),
  );

  it.effect("is read where the request is made: longer or shorter for one call", () =>
    Effect.gen(function* () {
      const silent = http(() => Effect.never);
      const within = (time: "2 seconds" | "5 minutes" | "Infinity") =>
        Eth.blockNumber().pipe(
          Effect.provideService(Transport.Timeout, time),
          Effect.provide(silent),
        );
      assert.deepStrictEqual(
        messageOf(yield* ended(within("2 seconds"), "2 seconds")),
        late("node.test", "2s"),
      );
      assert.strictEqual(yield* ended(within("5 minutes"), "4 minutes"), undefined);
      assert.deepStrictEqual(
        messageOf(yield* ended(within("5 minutes"), "5 minutes")),
        late("node.test", "5m"),
      );
      assert.strictEqual(yield* ended(within("Infinity"), "30 days"), undefined);
    }),
  );

  it.effect("each call of a batch has its own", () =>
    Effect.gen(function* () {
      const silent = Transport.bare(
        chain(1).pipe(Transport.http("https://node.test", { batch: {} })),
      ).pipe(Layer.provide(MockHttp.make(() => Effect.never).layer));
      const both = Effect.all(
        [
          Effect.exit(Eth.blockNumber()),
          Effect.exit(Eth.blockNumber().pipe(Effect.provideService(Transport.Timeout, "1 second"))),
        ],
        { concurrency: "unbounded" },
      ).pipe(Effect.provide(silent));
      const exit = yield* ended(both, "30 seconds");
      assert.isTrue(exit !== undefined && Exit.isSuccess(exit));
      const [first, second] = Exit.isSuccess(exit!) ? exit.value : [];
      assert.deepStrictEqual(messageOf(first), late("node.test"));
      assert.deepStrictEqual(messageOf(second), late("node.test", "1s"));
    }),
  );

  describe("of a first call that is long, over a node that batches", () => {
    /** A node on chain 1 that gives the block after 600 ms: a batch is answered once it is whole. */
    const slow = () =>
      MockHttp.make((body) => {
        const calls: ReadonlyArray<any> = [body].flat();
        const answers = calls.map((call) => MockHttp.result(call, "0x1"));
        const isLong = calls.some(({ method }) => method === "eth_blockNumber");
        return Effect.succeed(MockHttp.json(Array.isArray(body) ? answers : answers[0])).pipe(
          Effect.delay(isLong ? "600 millis" : "10 millis"),
        );
      });
    const batching = Transport.http("https://node.test", { timeout: "200 millis", batch: {} });
    const wrap = Transport.wrap({ request: (request, next) => next(request) });
    const patient = Effect.provideService(Transport.Timeout, "5 seconds");

    it.effect.each([
      ["alone", batching],
      [
        "with a window",
        Transport.http("https://node.test", {
          timeout: "200 millis",
          batch: { window: "10 millis" },
        }),
      ],
      ["in a fallback", Transport.fallback([batching, batching])],
      ["wrapped", (on: Parameters<typeof batching>[0]) => wrap(batching(on))],
    ] as const)("has the time it was given: the node, %s", ([, connector]) =>
      Effect.gen(function* () {
        const node = slow();
        const layer = Transport.bare(chain(1).pipe(connector as typeof batching)).pipe(
          Layer.provide(node.layer),
        );
        const reading = Eth.blockNumber().pipe(patient, Effect.provide(layer));
        const exit = yield* ended(reading, "1 second");
        assert.deepStrictEqual(messageOf(exit), []);
        assert.deepStrictEqual(exit, Exit.succeed(1n));
        assert.deepStrictEqual(
          node.bodies.map((body) => [body].flat().map(({ method }: any) => method)),
          [["eth_chainId"], ["eth_blockNumber"]],
        );
      }),
    );

    it.effect("takes no time from the calls beside it", () =>
      Effect.gen(function* () {
        const node = slow();
        const layer = Transport.bare(chain(1).pipe(batching)).pipe(Layer.provide(node.layer));
        const running = yield* Effect.all(
          [Eth.blockNumber().pipe(patient), Effect.exit(Eth.gasPrice())],
          { concurrency: "unbounded" },
        ).pipe(Effect.provide(layer), Effect.forkChild);
        yield* TestClock.adjust("1 second");
        const [block, price] = yield* Fiber.join(running);
        assert.strictEqual(block, 1n);
        // the price is in the batch of the long call, and keeps the time of the node
        assert.deepStrictEqual(messageOf(price), [
          "Timeout",
          "node.test did not answer eth_gasPrice within 200ms",
        ]);
      }),
    );
  });

  it.effect("holds over a WebSocket, and over IPC", () =>
    Effect.gen(function* () {
      const node = MockSocket.make((message) =>
        message.method === "eth_chainId" ? MockHttp.result(message, "0x1") : undefined,
      );
      const ipc = Transport.bare(chain(1).pipe(Transport.ipc())).pipe(Layer.provide(node.layer));
      for (const [layer, where] of [
        [webSocket(true), "node.test"],
        [ipc, "The node"],
      ] as const) {
        const reading = Eth.blockNumber().pipe(Effect.provide(layer));
        assert.strictEqual(yield* ended(reading, "29 seconds"), undefined);
        assert.deepStrictEqual(messageOf(yield* ended(reading, "30 seconds")), late(where));
      }
    }),
  );

  it.effect("a connection that does not open is not waited for that long", () =>
    Effect.gen(function* () {
      const reading = Eth.chainId().pipe(askedOnce, Effect.provide(webSocket(false)));
      const exit = yield* ended(reading, "30 seconds");
      assert.strictEqual(messageOf(exit)[0], "Unreachable");
    }),
  );

  it.effect("a fallback goes on to the next node", () =>
    Effect.gen(function* () {
      const silent = Transport.http("https://silent.test");
      const other = Transport.http("https://other.test");
      const layer = Transport.bare(chain(1).pipe(Transport.fallback([silent, other]))).pipe(
        Layer.provide(nodes((host) => host === "other.test")),
      );
      const reading = Eth.blockNumber().pipe(Effect.provide(layer));
      assert.deepStrictEqual(yield* ended(reading, "31 seconds"), Exit.succeed(1n));
    }),
  );

  describe("over a wallet", () => {
    /** A wallet that says its chain, and nothing else. */
    const provider = MockProvider.make([
      MockProvider.handler(Eth.chainId, () => Effect.succeed(1)),
      ...["eth_blockNumber", "eth_subscribe", "personal_sign"].map((method) => ({
        method,
        respond: () => Effect.never,
      })),
    ]);

    it.effect.each([
      ["of a chain", Transport.bare(chain(1).pipe(Transport.eip1193(provider)))],
      ["on whichever chain it is", Eip1193.bare(provider)],
    ] as const)("%s, a read has it, and what asks a person has none", ([, layer]) =>
      Effect.gen(function* () {
        const reading = Eth.blockNumber().pipe(Effect.provide(layer));
        assert.strictEqual(yield* ended(reading, "29 seconds"), undefined);
        assert.deepStrictEqual(messageOf(yield* ended(reading, "30 seconds")), late("The wallet"));
        const sooner = Effect.provideService(Transport.Timeout, "2 seconds");
        assert.deepStrictEqual(
          messageOf(yield* ended(sooner(reading), "2 seconds")),
          late("The wallet", "2s"),
        );
        const asked = (method: string) =>
          Transport.Transport.use((wallet) => wallet.request(method, [])).pipe(
            sooner,
            Effect.provide(layer),
          );
        const subscribing = yield* ended(asked("eth_subscribe"), "2 seconds");
        assert.strictEqual(messageOf(subscribing)[0], "Timeout");
        // its user is thinking
        assert.strictEqual(yield* ended(asked("personal_sign"), "1 day"), undefined);
      }),
    );
  });
});
