import { assert, describe, it } from "@effect/vitest";
import { Clock, Duration, Effect, Fiber, Layer, Random, Result, Schedule } from "effect";
import { TestClock } from "effect/testing";
import { mainnet } from "../../src/chains.ts";
import { Address, Call, Erc20, RpcError, Transport, TransportError } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { reasonOf } from "../harness/reasonOf.ts";
import { chain } from "../harness/chains.ts";
import * as MockHttp from "../harness/mockHttp.ts";

type Answer = Effect.Effect<unknown, Transport.Error>;

const failed = (reason: TransportError.TransportError["reason"]) =>
  new TransportError.TransportError({ reason, message: `failed: ${reason._tag}` });
const down = failed({ _tag: "Unreachable" });
const busy = (retryAfter?: Duration.Duration) =>
  RpcError.fromWire(
    { code: -32005, message: "Too many requests" },
    { status: 429, ...(retryAfter === undefined ? {} : { retryAfter }) },
  );

/** A node on chain 1. `asked` is what it was asked but its chain, and at which millisecond. */
const node = (answer: (nth: number, method: string) => Answer) => {
  const asked: Array<{ readonly method: string; readonly at: number }> = [];
  const connector = Transport.fromLayer(
    Layer.succeed(Transport.Transport)({
      request: (method) =>
        method === "eth_chainId"
          ? Effect.succeed("0x1")
          : Effect.flatMap(Clock.currentTimeMillis, (at) => {
              asked.push({ method, at });
              return answer(asked.length, method);
            }),
    }),
  );
  return { asked, connector, times: () => asked.map(({ at }) => at) };
};

/** Runs a program on the clock of the test, which goes on for an hour. No test waits. */
const run = <A, E>(program: Effect.Effect<A, E, Transport.Transport>, on: Transport.Connector) =>
  Effect.gen(function* () {
    const running = yield* program.pipe(
      Effect.provide(Transport.bare(chain(1).pipe(on))),
      Random.withSeed("retries"),
      Effect.result,
      Effect.forkChild,
    );
    yield* TestClock.adjust("1 hour");
    return yield* Fiber.join(running);
  });

const asks = (method: string) =>
  Transport.Transport.use((transport) => transport.request(method, []));

/** The pauses between the times a node was asked. */
const pauses = (times: ReadonlyArray<number>) =>
  times.slice(1).map((time, index) => time - times[index]!);

describe("Transport.Retries, by default", () => {
  it.effect("a read that fails is asked 3 more times, after pauses that double", () =>
    Effect.gen(function* () {
      const a = node(() => Effect.fail(down));
      const exit = yield* run(Eth.blockNumber(), a.connector);
      assert.deepStrictEqual(exit, Result.fail(down));
      assert.lengthOf(a.asked, 4);
      const waited = pauses(a.times());
      for (const [index, pause] of [250, 500, 1000].entries()) {
        assert.isAtLeast(waited[index]!, pause * 0.8);
        assert.isAtMost(waited[index]!, pause * 1.2);
      }
      // a little random, so that the programs that failed together do not come back together
      assert.notDeepEqual(waited, [250, 500, 1000]);
    }),
  );

  it.effect("the first answer ends it", () =>
    Effect.gen(function* () {
      const a = node((nth) => (nth < 3 ? Effect.fail(busy()) : Effect.succeed("0x7")));
      assert.deepStrictEqual(yield* run(Eth.blockNumber(), a.connector), Result.succeed(7n));
      assert.lengthOf(a.asked, 3);
    }),
  );

  it.effect("calls that left on their own each have a pause of their own", () =>
    Effect.gen(function* () {
      const a = node(() => Effect.fail(down));
      yield* run(
        Effect.all(
          Array.from({ length: 20 }, () => Effect.exit(Eth.blockNumber())),
          { concurrency: "unbounded" },
        ),
        a.connector,
      );
      assert.lengthOf(a.asked, 80);
      // even when they failed in the same millisecond: they do not come back at once
      assert.isAbove(new Set(a.times()).size, 40);
    }),
  );

  const again = [
    ["an HTTP 408", failed({ _tag: "HttpStatus", status: 408, body: "" })],
    ["an HTTP 429", failed({ _tag: "HttpStatus", status: 429, body: "" })],
    ["an HTTP 502", failed({ _tag: "HttpStatus", status: 502, body: "" })],
    ["a node that is not reached", down],
    ["a lost connection", failed({ _tag: "ConnectionLost" })],
    ["a rate limit", busy()],
    [
      "an internal error with an HTTP 503",
      RpcError.fromWire({ code: -32603, message: "Internal error" }, { status: 503 }),
    ],
  ] as const;
  const once = [
    ["an HTTP 401", failed({ _tag: "HttpStatus", status: 401, body: "" })],
    ["an HTTP 404", failed({ _tag: "HttpStatus", status: 404, body: "" })],
    ["an HTTP 501", failed({ _tag: "HttpStatus", status: 501, body: "" })],
    ["no answer in time", failed({ _tag: "Timeout" })],
    ["a layer that was released", failed({ _tag: "Closed" })],
    ["an answer that is not JSON-RPC", failed({ _tag: "MalformedResponse", body: "" })],
    ["a request that cannot be written", failed({ _tag: "Unserializable" })],
    ["a revert", RpcError.fromWire({ code: 3, message: "execution reverted" }, { status: 500 })],
    [
      "a revert with an HTTP 408",
      RpcError.fromWire({ code: 3, message: "execution reverted" }, { status: 408 }),
    ],
    [
      "a call that ran out of time, with an HTTP 408",
      RpcError.fromWire({ code: -32603, message: "Timeout expired" }, { status: 408 }),
    ],
    ["wrong params", RpcError.fromWire({ code: -32602, message: "Invalid params" })],
    ["an internal error", RpcError.fromWire({ code: -32603, message: "Internal error" })],
  ] as const;

  it.effect.each([
    ...again.map(([what, error]) => [what, error, 4] as const),
    ...once.map(([what, error]) => [what, error, 1] as const),
  ])("%s: isTransient says whether it is asked again", ([, error, times]) =>
    Effect.gen(function* () {
      assert.strictEqual(Transport.isTransient(error), times > 1);
      const a = node(() => Effect.fail(error));
      assert.deepStrictEqual(yield* run(Eth.blockNumber(), a.connector), Result.fail(error));
      assert.lengthOf(a.asked, times);
    }),
  );
});

describe("Transport.Retries, and a server that says how long to wait", () => {
  it.effect("it is waited for as long, and no shorter pause is made", () =>
    Effect.gen(function* () {
      const a = node((nth) =>
        nth === 1 ? Effect.fail(busy(Duration.seconds(3))) : Effect.succeed("0x7"),
      );
      assert.deepStrictEqual(yield* run(Eth.blockNumber(), a.connector), Result.succeed(7n));
      assert.deepStrictEqual(pauses(a.times()), [3000]);
    }),
  );

  it.effect("a pause that is longer already is kept", () =>
    Effect.gen(function* () {
      const a = node(() => Effect.fail(busy(Duration.millis(10))));
      yield* run(Eth.blockNumber(), a.connector);
      assert.isTrue(pauses(a.times()).every((pause) => pause >= 200));
      assert.lengthOf(a.asked, 4);
    }),
  );

  it.effect("10 seconds are waited for, and more fail at once", () =>
    Effect.gen(function* () {
      for (const [seconds, times] of [
        [10, 4],
        [11, 1],
      ] as const) {
        const a = node(() => Effect.fail(busy(Duration.seconds(seconds))));
        yield* run(Eth.blockNumber(), a.connector);
        assert.lengthOf(a.asked, times);
      }
    }),
  );

  it.effect("over HTTP, it is the header Retry-After", () =>
    Effect.gen(function* () {
      const times: Array<number> = [];
      const http = MockHttp.make((body) =>
        Effect.map(Clock.currentTimeMillis, (at) => {
          if (body.method === "eth_chainId") return MockHttp.json(MockHttp.result(body, "0x1"));
          times.push(at);
          return times.length === 1
            ? new Response("slow down", { status: 429, headers: { "retry-after": "2" } })
            : MockHttp.json(MockHttp.result(body, "0x7"));
        }),
      );
      const reading = yield* Eth.blockNumber().pipe(
        Effect.provide(
          Transport.bare(chain(1).pipe(Transport.http("https://node.test"))).pipe(
            Layer.provide(http.layer),
          ),
        ),
        Effect.forkChild,
      );
      yield* TestClock.adjust("1 minute");
      assert.strictEqual(yield* Fiber.join(reading), 7n);
      assert.deepStrictEqual(pauses(times), [2000]);
    }),
  );
});

describe("Transport.Retries, and what is never sent twice", () => {
  const always = Effect.provideService(Transport.Retries, { while: () => true });

  it.effect.each([
    "eth_accounts",
    "eth_blobBaseFee",
    "eth_blockNumber",
    "eth_call",
    "eth_createAccessList",
    "eth_estimateGas",
    "eth_feeHistory",
    "eth_gasPrice",
    "eth_getFilterLogs",
    "eth_getLogs",
    // the one name with `send` in it: it is listed, and reads
    "eth_getTransactionBySenderAndNonce",
    "eth_getSomethingNew",
    "eth_maxPriorityFeePerGas",
    "eth_simulateV1",
    "eth_syncing",
    "net_version",
    "web3_clientVersion",
    "web3_sha3",
    "txpool_status",
    "trace_replayTransaction",
    "debug_traceCall",
    "debug_getRawBlock",
    // what the bundlers add to those of the standard
    "pimlico_getUserOperationGasPrice",
    "pimlico_getUserOperationStatus",
    "rundler_getUserOperationGasPrice",
  ])("%s reads: it is asked again", (method) =>
    Effect.gen(function* () {
      const a = node(() => Effect.fail(down));
      yield* run(asks(method), a.connector);
      assert.lengthOf(a.asked, 4);
    }),
  );

  it.effect.each([
    "eth_sendRawTransaction",
    "eth_sendTransaction",
    "eth_signTypedData_v4",
    "eth_requestAccounts",
    "eth_getEncryptionPublicKey",
    "personal_sign",
    "wallet_sendCalls",
    "anvil_mine",
    "acme_order",
    // a name nobody listed, in each namespace that reads
    "eth_unknown",
    "eth_getUnknownSend",
    "eth_getUserSignature",
    "net_unknown",
    "web3_sendRawTransaction",
    "txpool_sendTransaction",
    "trace_unknown",
    "debug_setHead",
    "debug_getUnknown",
    "debug_traceUnknown",
    "pimlico_sendUserOperationNow",
    "rundler_unknown",
    // and what ends as the methods of filters do
    "eth_unknownFilter",
    "acme_newFilter",
    "wallet_newFilter",
    "personal_signFilter",
  ])("%s is sent once, whatever `while` says", (method) =>
    Effect.gen(function* () {
      for (const error of [down, busy()]) {
        const a = node(() => Effect.fail(error));
        yield* run(always(asks(method)), a.connector);
        assert.lengthOf(a.asked, 1);
      }
    }),
  );

  it.effect.each(["eth_subscribe", "eth_newFilter", "eth_getFilterChanges", "eth_uninstallFilter"])(
    "%s is sent again only where the node refused it for its rate",
    (method) =>
      Effect.gen(function* () {
        for (const [error, times] of [
          // it may have run, and its logs or its id would be lost
          [down, 1],
          [failed({ _tag: "ConnectionLost" }), 1],
          [busy(), 4],
        ] as const) {
          const a = node(() => Effect.fail(error));
          yield* run(asks(method), a.connector);
          assert.lengthOf(a.asked, times);
        }
      }),
  );

  it.effect("a member of several on another chain is not asked again", () =>
    Effect.gen(function* () {
      const [a, b] = [node(() => Effect.fail(down)), node(() => Effect.succeed("0x7"))];
      const wrong = Transport.wrap({
        request: (request, next) =>
          request.method === "eth_chainId" ? Effect.succeed("0xa") : next(request),
      });
      const both = Transport.fallback([
        a.connector,
        (given: Parameters<typeof b.connector>[0]) => wrong(b.connector(given)),
      ]);
      const failure = yield* run(always(Eth.blockNumber()), both);
      assert.deepStrictEqual(Result.isFailure(failure) && reasonOf(failure.failure), {
        _tag: "WrongChain",
        expected: 1,
        actual: 10,
      });
      assert.lengthOf(b.asked, 1);
    }),
  );

  it.effect("nor is one whose layer was released, for as long as the schedule goes on", () =>
    Effect.gen(function* () {
      let looked = 0;
      const a = node(() => Effect.fail(failed({ _tag: "Closed" })));
      const endless = Effect.provideService(Transport.Retries, {
        while: () => (looked++, true),
        schedule: Schedule.spaced("500 millis"),
      });
      const failure = yield* run(endless(Eth.blockNumber()), a.connector);
      assert.isTrue(Result.isFailure(failure));
      assert.deepStrictEqual([a.asked.length, looked], [1, 0]);
    }),
  );

  it.effect("a transport on another chain is not asked again", () =>
    Effect.gen(function* () {
      const a = node(() => Effect.succeed("0x7"));
      const reading = yield* always(Eth.blockNumber()).pipe(
        Effect.provide(Transport.bare(chain(10).pipe(a.connector))),
        Effect.result,
        Effect.forkChild,
      );
      yield* TestClock.adjust("1 hour");
      assert.isTrue(Result.isFailure(yield* Fiber.join(reading)));
      assert.lengthOf(a.asked, 1);
    }),
  );
});

describe("Transport.Retries, as it is set", () => {
  it.effect("for one call: `while` says which failures, and `schedule` the pauses", () =>
    Effect.gen(function* () {
      const a = node(() => Effect.fail(down));
      const never = Effect.provideService(Transport.Retries, { while: () => false });
      yield* run(never(Eth.blockNumber()), a.connector);
      assert.lengthOf(a.asked, 1);

      const b = node(() => Effect.fail(failed({ _tag: "Timeout" })));
      const patient = Effect.provideService(Transport.Retries, {
        while: (error) => error._tag === "TransportError" && error.reason._tag === "Timeout",
        schedule: Schedule.max([Schedule.spaced("1 second"), Schedule.recurs(5)]),
      });
      yield* run(patient(Eth.blockNumber()), b.connector);
      // no jitter but the one of the schedule
      assert.deepStrictEqual(pauses(b.times()), [1000, 1000, 1000, 1000, 1000]);
    }),
  );

  it.effect("for a program, as a layer", () =>
    Effect.gen(function* () {
      const a = node(() => Effect.fail(down));
      const twice = Layer.succeed(Transport.Retries, { schedule: Schedule.recurs(1) });
      yield* run(Eth.blockNumber().pipe(Effect.provide(twice)), a.connector);
      assert.lengthOf(a.asked, 2);
    }),
  );
});

describe("Transport.Retries, around several nodes", () => {
  it.effect("the next node is asked at once, with no pause", () =>
    Effect.gen(function* () {
      const [a, b] = [node(() => Effect.fail(busy())), node(() => Effect.succeed("0x7"))];
      const both = Transport.fallback([a.connector, b.connector]);
      assert.deepStrictEqual(yield* run(Eth.blockNumber(), both), Result.succeed(7n));
      assert.deepStrictEqual([a.times(), b.times()], [[0], [0]]);
    }),
  );

  it.effect("a pause is made when every node failed, then they are asked again", () =>
    Effect.gen(function* () {
      const first = (nth: number) => (nth === 1 ? Effect.fail(busy()) : Effect.succeed("0x7"));
      const [a, b] = [node(first), node(first)];
      const both = Transport.fallback([a.connector, b.connector]);
      assert.deepStrictEqual(yield* run(Eth.blockNumber(), both), Result.succeed(7n));
      assert.strictEqual(a.asked.length + b.asked.length, 3);
    }),
  );
});

describe("the longest that a read or a send can last, with the defaults", () => {
  /** What a node does with a request: `undefined` is an answer. */
  type Does = (method: string) => Effect.Effect<Response, unknown> | undefined;
  const isDown: Does = () => Effect.fail(new TypeError("fetch failed"));
  const isSilent: Does = () => Effect.never;
  const saysItsChain: Does = (method) => (method === "eth_chainId" ? undefined : Effect.never);
  const isInTrouble: Does = () =>
    Effect.succeed(new Response("busy", { status: 503, headers: { "retry-after": "10" } })).pipe(
      Effect.delay("29 seconds"),
    );

  const over = (does: Does): Transport.Connector => {
    const { layer } = MockHttp.make(
      (body) => does(body.method) ?? Effect.succeed(MockHttp.json(MockHttp.result(body, "0x1"))),
    );
    return (chain) => {
      const on = Transport.http("https://node.test")(chain);
      return {
        ...on,
        transport: Layer.provide(on.transport, layer),
      };
    };
  };

  /** How long a program lasts, in whole seconds. */
  const lasts = (
    program: Effect.Effect<unknown, unknown, Transport.Transport | Call.Reader>,
    does: Does[],
  ) =>
    Effect.gen(function* () {
      const [node, ...others] = does.map(over);
      const start = yield* Clock.currentTimeMillis;
      const on = others.length === 0 ? node! : Transport.fallback([node!, ...others]);
      const running = yield* Effect.exit(program).pipe(
        Effect.andThen(Clock.currentTimeMillis),
        Effect.provide(Transport.layer(mainnet.pipe(on))),
        Random.withSeed("retries"),
        Effect.forkChild,
      );
      yield* TestClock.adjust("1 hour");
      return Math.round(((yield* Fiber.join(running)) - start) / 1_000);
    });

  const usdc = Erc20(Address.makeUnsafe("0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"));
  const balance = usdc.balanceOf(Address.zero);
  const three = Effect.all([balance, usdc.totalSupply(), usdc.decimals()], {
    concurrency: "unbounded",
  });
  const send = Effect.asVoid(asks("eth_sendRawTransaction"));

  // one read, three together, a send
  it.effect.each([
    ["a node that refuses the connection", [isDown], 2, 2, 2],
    ["a silent node", [isSilent], 30, 30, 30],
    ["one that says its chain, and nothing more", [saysItsChain], 30, 30, 30],
    ["two silent nodes", [isSilent, isSilent], 60, 60, 60],
    ["a server in trouble, that asks to wait", [isInTrouble], 146, 146, 30],
    ["two of them", [isInTrouble, isInTrouble], 262, 262, 58],
  ] as const)("%s", ([, does, one, several, sent]) =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        [
          yield* lasts(balance, [...does]),
          yield* lasts(three, [...does]),
          yield* lasts(send, [...does]),
        ],
        [one, several, sent],
      );
    }),
  );
});
