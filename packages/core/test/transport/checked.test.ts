import { assert, describe, it } from "@effect/vitest";
import { Deferred, type Duration, Effect, Exit, Fiber, Layer, Result, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import {
  type Address,
  Block,
  RpcError,
  Signer,
  Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { MockProvider } from "../../src/testing.ts";
import { reasonOf } from "../harness/reasonOf.ts";
import { askedOnce } from "../harness/askedOnce.ts";
import { chain } from "../harness/chains.ts";
import { dateSet, ways } from "../harness/dateSet.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { header, pusher, until, watching } from "../harness/pushers.ts";
import { alone } from "../harness/transports.ts";

const down = new TransportError.TransportError({
  reason: { _tag: "Unreachable" },
  message: "The node is down",
});

const ACCOUNT = "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed" as Address.Address;

interface Node {
  chainId: Effect.Effect<unknown, Transport.Error>;
  /** What it was asked, in order. */
  readonly asked: Array<string>;
  readonly connector: Transport.Connector;
}

/** A node that says its chain as `chainId` does, and answers `0x7` to the rest, in its time. */
const node = (
  chainId: Effect.Effect<unknown, Transport.Error>,
  answer: Effect.Effect<unknown> = Effect.succeed("0x7"),
) => {
  const self: Node = {
    chainId,
    asked: [],
    connector: Transport.fromLayer(
      Layer.succeed(Transport.Transport)({
        request: (method) =>
          Effect.suspend((): Effect.Effect<unknown, Transport.Error> => {
            self.asked.push(method);
            return method === "eth_chainId" ? self.chainId : answer;
          }),
      }),
    ),
  };
  return self;
};

const over = (on: Transport.Connector<never, any>, id = 1) =>
  Effect.provide(Transport.bare(chain(id).pipe(on)));

const send = Transport.Transport.use((transport) =>
  transport.request("eth_sendRawTransaction", ["0x00"]),
);

describe("the chain of a transport, asked with its first request", () => {
  it.effect("a layer is built while its node is silent, and asks it nothing", () =>
    Effect.gen(function* () {
      const a = node(Effect.never);
      const scope = yield* Effect.scope;
      yield* Layer.buildWithScope(Transport.layer(chain(1).pipe(a.connector)), scope);
      yield* Layer.buildWithScope(Transport.chains([chain(1).pipe(a.connector)]), scope);
      assert.deepStrictEqual(a.asked, []);
    }),
  );

  it.effect("Transport.chainId waits for it, and is asked with what comes after", () =>
    Effect.gen(function* () {
      const a = node(Effect.succeed("0x1"));
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Effect.all([Transport.chainId, Transport.chainId]), [1, 1]);
        yield* send;
        assert.strictEqual(yield* Transport.chainId, 1);
      }).pipe(over(a.connector));
      assert.deepStrictEqual(a.asked, ["eth_chainId", "eth_sendRawTransaction"]);

      const wrong = node(Effect.succeed("0x2105"));
      const error = yield* Effect.flip(Transport.chainId).pipe(over(wrong.connector));
      assert.deepStrictEqual(reasonOf(error), { _tag: "WrongChain", expected: 1, actual: 8453 });
    }),
  );

  it.effect("a wallet is asked nothing while the node is on another chain", () =>
    Effect.gen(function* () {
      for (const [says, asked] of [
        ["0x1", true],
        ["0x2105", false],
      ] as const) {
        const a = node(Effect.succeed(says));
        const provider = MockProvider.make([
          { method: "eth_chainId", respond: () => Effect.succeed("0x1") },
          { method: "eth_accounts", respond: () => Effect.succeed([ACCOUNT]) },
          { method: "eth_sendTransaction", respond: () => Effect.succeed(`0x${"7e".repeat(32)}`) },
        ]);
        const sending = Tx.submit({ to: ACCOUNT, value: 1n }).pipe(
          Effect.provide(Signer.wallet(provider)),
        );
        for (const on of [a.connector, Transport.fallback([a.connector, a.connector])]) {
          const sent = yield* Effect.result(sending.pipe(over(on)));
          assert.strictEqual(Result.isSuccess(sent), asked);
          if (Result.isFailure(sent)) {
            assert.strictEqual((reasonOf(sent.failure) as { _tag: string })._tag, "WrongChain");
          }
        }
        assert.strictEqual(provider.requests.length > 0, asked);
      }
    }).pipe(Effect.scoped),
  );

  it.effect("the node is asked again when the one who asked was cut, and never hears it", () =>
    Effect.gen(function* () {
      // a server that runs each request apart, as Workers do, stops what a request asked with it
      let isCut = true;
      const a = node(Effect.suspend(() => (isCut ? Effect.never : Effect.succeed("0x1"))));
      yield* Effect.gen(function* () {
        yield* Effect.forkChild(send, { startImmediately: true });
        yield* until(() => a.asked.length === 1);
        isCut = false;
        yield* TestClock.adjust("4 seconds");
        const early = yield* Effect.forkChild(Effect.exit(send), { startImmediately: true });
        yield* TestClock.adjust("1 second");
        assert.deepStrictEqual(a.asked, ["eth_chainId"]);
        assert.isUndefined(early.pollUnsafe());
        assert.strictEqual(yield* send, "0x7");
        assert.deepStrictEqual(a.asked, ["eth_chainId", "eth_chainId", "eth_sendRawTransaction"]);
        yield* send;
        assert.lengthOf(a.asked, 4);
      }).pipe(over(a.connector));
    }),
  );

  it.effect("a read leaves with the question, and its answer waits for the one of it", () =>
    Effect.gen(function* () {
      const said = yield* Deferred.make<string>();
      const a = node(Deferred.await(said));
      const reading = yield* Effect.forkChild(Eth.blockNumber().pipe(over(a.connector)));
      yield* until(() => a.asked.length === 2);
      assert.deepStrictEqual(a.asked, ["eth_chainId", "eth_blockNumber"]);
      // the node answered the read, and nobody was given it
      yield* TestClock.adjust("1 second");
      assert.isUndefined(reading.pollUnsafe());
      yield* Deferred.succeed(said, "0x1");
      assert.strictEqual(yield* Fiber.join(reading), 7n);
    }),
  );

  it.effect("what sends waits for the answer, and is not sent on another chain", () =>
    Effect.gen(function* () {
      for (const [says, sent] of [
        ["0x1", true],
        ["0x2105", false],
      ] as const) {
        const said = yield* Deferred.make<string>();
        const a = node(Deferred.await(said));
        const sending = yield* Effect.forkChild(Effect.result(send.pipe(over(a.connector))));
        yield* TestClock.adjust("1 second");
        assert.deepStrictEqual(a.asked, ["eth_chainId"]);
        yield* Deferred.succeed(said, says);
        assert.strictEqual(Result.isSuccess(yield* Fiber.join(sending)), sent);
        assert.strictEqual(a.asked.includes("eth_sendRawTransaction"), sent);
      }
    }),
  );

  it.effect("is asked once, for all who are first together and all who come after", () =>
    Effect.gen(function* () {
      const a = node(Effect.andThen(Effect.yieldNow, Effect.succeed("0x1")));
      yield* Effect.gen(function* () {
        yield* Effect.all([Eth.blockNumber(), send, Eth.gasPrice(), Eth.chainId()], {
          concurrency: "unbounded",
        });
        yield* Eth.blockNumber();
      }).pipe(over(a.connector));
      assert.lengthOf(
        a.asked.filter((method) => method === "eth_chainId"),
        1,
      );
    }),
  );

  it.effect("a node on another chain fails every request but the one that says it", () =>
    Effect.gen(function* () {
      const a = node(Effect.succeed("0x2105"));
      yield* Effect.gen(function* () {
        for (const request of [Eth.blockNumber(), send, Eth.gasPrice()]) {
          const error = yield* Effect.flip(request);
          assert.deepStrictEqual(reasonOf(error), {
            _tag: "WrongChain",
            expected: 1,
            actual: 8453,
          });
          assert.strictEqual(
            error.message,
            "The transport custom given for Chain 1 (chain 1) is on chain 8453",
          );
        }
        assert.strictEqual(yield* Eth.chainId(), 8453);
      }).pipe(over(a.connector));
    }),
  );

  it.effect("a node that has no eth_chainId is not contradicted, and not asked again", () =>
    Effect.gen(function* () {
      const a = node(
        Effect.fail(RpcError.fromWire({ code: -32601, message: "the method does not exist" })),
      );
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Eth.blockNumber(), 7n);
        assert.strictEqual(yield* send, "0x7");
      }).pipe(over(a.connector));
      assert.lengthOf(
        a.asked.filter((method) => method === "eth_chainId"),
        1,
      );
    }),
  );

  it.effect.each([
    ["a node that is down", down],
    ["one over its rate", RpcError.fromWire({ code: 429, message: "slow" }, { status: 429 })],
    ["one in trouble", RpcError.fromWire({ code: -32603, message: "Internal error" })],
    [
      "one that asks for a key",
      RpcError.fromWire({ code: -32000, message: "key" }, { status: 401 }),
    ],
  ] as const)(
    "a question that %s did not answer is asked again by the next request",
    ([, failure]) =>
      Effect.gen(function* () {
        const a = node(Effect.fail(failure));
        yield* Effect.gen(function* () {
          // nothing is sent to a node nobody knows the chain of, and no read is given
          for (const request of [send, Eth.blockNumber(), Transport.chainId]) {
            const waiting = yield* Effect.forkChild(Effect.flip(request));
            yield* TestClock.adjust("5 seconds");
            assert.strictEqual(yield* Fiber.join(waiting), failure);
          }
          assert.notInclude(a.asked, "eth_sendRawTransaction");
          a.chainId = Effect.succeed("0x1");
          assert.strictEqual(yield* send, "0x7");
        }).pipe(over(a.connector));
      }),
  );

  it.effect(
    "a node that was on another chain is asked again, and used once it is on the right",
    () =>
      Effect.gen(function* () {
        const a = node(Effect.succeed("0x2105"));
        yield* Effect.gen(function* () {
          yield* Effect.flip(Eth.blockNumber());
          yield* Effect.flip(send);
          a.chainId = Effect.succeed("0x1");
          assert.strictEqual(yield* send, "0x7");
          assert.strictEqual(yield* Eth.blockNumber(), 7n);
        }).pipe(over(a.connector));
        const questions = a.asked.filter((method) => method === "eth_chainId");
        assert.lengthOf(questions, 3);
      }),
  );

  it.effect("who gives up does not take the answer from the others", () =>
    Effect.gen(function* () {
      const said = yield* Deferred.make<string>();
      const a = node(Deferred.await(said));
      yield* Effect.gen(function* () {
        const first = yield* Effect.forkChild(Eth.blockNumber());
        yield* until(() => a.asked.length === 2);
        const second = yield* Effect.forkChild(Eth.gasPrice());
        yield* until(() => a.asked.length === 3);
        yield* Fiber.interrupt(first);
        yield* Deferred.succeed(said, "0x1");
        assert.strictEqual(yield* Fiber.join(second), 7n);
      }).pipe(over(a.connector));
    }),
  );
});

describe("the question, whoever is the first to ask", () => {
  const timeout = (duration: Duration.Input) => Effect.provideService(Transport.Timeout, duration);

  /** Runs `first`, then the others once it asked, on the clock of the test. */
  const together = (
    a: Node,
    first: Effect.Effect<unknown, unknown, Transport.Transport>,
    ...others: ReadonlyArray<Effect.Effect<unknown, unknown, Transport.Transport>>
  ) =>
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const context = yield* Layer.buildWithScope(
        Transport.bare(chain(1).pipe(a.connector)),
        scope,
      );
      const run = (program: Effect.Effect<unknown, unknown, Transport.Transport>) =>
        Effect.forkChild(Effect.result(Effect.provide(program, context)));
      const running = [yield* run(first)];
      yield* until(() => a.asked.includes("eth_chainId"));
      for (const other of others) running.push(yield* run(other));
      return running;
    });
  const failureOf = (fiber: Fiber.Fiber<Result.Result<unknown, unknown>>) => {
    const exit = fiber.pollUnsafe();
    return exit !== undefined && Exit.isSuccess(exit) && Result.isFailure(exit.value)
      ? (reasonOf(exit.value.failure) as { readonly _tag: string })._tag
      : exit;
  };

  it.effect("a first one that has for ever holds nobody", () =>
    Effect.gen(function* () {
      const a = node(Effect.never);
      const [patient, read, sending] = yield* together(
        a,
        Eth.blockNumber().pipe(timeout("Infinity")),
        Eth.blockNumber(),
        send,
      );
      yield* TestClock.adjust("29 seconds");
      assert.isUndefined(failureOf(read!));
      yield* TestClock.adjust("1 second");
      assert.strictEqual(failureOf(read!), "Timeout");
      assert.strictEqual(failureOf(sending!), "Timeout");
      // it waits for the node as long as it asked to, and leaves nothing behind
      assert.isUndefined(failureOf(patient!));
      yield* Fiber.interrupt(patient!);
    }),
  );

  it.effect("one that has little time cuts nobody's, and waits no longer than it said", () =>
    Effect.gen(function* () {
      const a = node(Effect.delay(Effect.succeed("0x1"), "10 seconds"));
      const [hurried, read] = yield* together(
        a,
        Eth.blockNumber().pipe(timeout("2 seconds")),
        Eth.blockNumber(),
      );
      yield* TestClock.adjust("1999 millis");
      assert.isUndefined(failureOf(hurried!));
      yield* TestClock.adjust("1 millis");
      assert.strictEqual(failureOf(hurried!), "Timeout");
      yield* TestClock.adjust("8 seconds");
      assert.deepStrictEqual(yield* Fiber.join(read!), Result.succeed(7n));
    }),
  );

  for (const [to, skew] of ways) {
    it.effect(`has all its time, and no more, when the date is set ${to} meanwhile`, () =>
      Effect.gen(function* () {
        const a = node(Effect.never, Effect.delay(Effect.succeed("0x7"), "1 second"));
        const date = yield* dateSet;
        const [read] = yield* together(a, Eth.blockNumber()).pipe(date.provide);
        yield* date.by(skew);
        yield* TestClock.adjust("1 second");
        yield* TestClock.adjust("28 seconds");
        assert.isUndefined(failureOf(read!));
        yield* TestClock.adjust("1 second");
        assert.strictEqual(failureOf(read!), "Timeout");
      }),
    );
  }

  it.effect("nor is the time of the request it sends the one of the first who asked", () =>
    Effect.gen(function* () {
      const a = node(Effect.never);
      const server = MockHttp.make((body) => {
        a.asked.push(body.method);
        const answer = Effect.sync(() => MockHttp.json(MockHttp.result(body, "0x1")));
        return body.method === "eth_chainId" ? Effect.delay(answer, "10 seconds") : answer;
      });
      // over HTTP, where the time of a request is kept
      const http = Transport.fromLayer(
        alone(Transport.http("http://node.test")).pipe(Layer.provide(server.layer)),
      );
      const [hurried, read] = yield* together(
        { ...a, connector: http },
        Eth.blockNumber().pipe(timeout("2 seconds")),
        Eth.blockNumber(),
      );
      yield* TestClock.adjust("2 seconds");
      assert.strictEqual(failureOf(hurried!), "Timeout");
      yield* TestClock.adjust("8 seconds");
      assert.deepStrictEqual(yield* Fiber.join(read!), Result.succeed(1n));
      assert.lengthOf(
        a.asked.filter((method) => method === "eth_chainId"),
        1,
      );
    }),
  );

  it.effect("the time a read took is time the question had", () =>
    Effect.gen(function* () {
      const a = node(Effect.never);
      const slow = Transport.wrap({
        request: (request, next) =>
          request.method === "eth_chainId"
            ? next(request)
            : Effect.delay(next(request), "20 seconds"),
      });
      const connector = ((given: Parameters<typeof a.connector>[0]) =>
        slow(a.connector(given))) as Transport.Connector;
      const [read] = yield* together({ ...a, connector }, Eth.blockNumber());
      yield* TestClock.adjust("30 seconds");
      assert.strictEqual(failureOf(read!), "Timeout");
    }),
  );

  it.effect("one that is asked once does not take the tries of the others", () =>
    Effect.gen(function* () {
      let left = 2;
      const busy = RpcError.fromWire({ code: 429, message: "slow down" }, { status: 429 });
      const a = node(
        Effect.suspend(() => (left-- > 0 ? Effect.fail(busy) : Effect.succeed("0x1"))),
      );
      const running = yield* together(a, askedOnce(send), send, Eth.blockNumber());
      yield* TestClock.adjust("5 seconds");
      for (const fiber of running) assert.isTrue(Result.isSuccess(yield* Fiber.join(fiber)));
    }),
  );

  it.effect("ends with the layer, and who still waits is told", () =>
    Effect.gen(function* () {
      let given = 0;
      const a = node(Effect.onInterrupt(Effect.never, () => Effect.sync(() => given++)));
      const scope = yield* Scope.make();
      const context = yield* Layer.buildWithScope(
        Transport.bare(chain(1).pipe(a.connector)),
        scope,
      );
      const waiting = yield* send.pipe(Effect.flip, Effect.provide(context), Effect.forkChild);
      yield* until(() => a.asked.length === 1);
      yield* Scope.close(scope, Exit.void);
      assert.deepStrictEqual(reasonOf(yield* Fiber.join(waiting)), { _tag: "Closed" });
      yield* until(() => given === 1);
    }),
  );
});

describe("the chain of a transport that pushes", () => {
  it.effect("a subscription waits for a node that starts after the program", () =>
    Effect.gen(function* () {
      const a = pusher("a");
      a.socket.reachable = false;
      yield* Effect.gen(function* () {
        const { seen, fiber } = yield* watching;
        yield* TestClock.adjust("20 seconds");
        assert.isUndefined(fiber.pollUnsafe());
        a.socket.reachable = true;
        yield* TestClock.adjust("10 seconds");
        yield* until(() => a.subscribed() === 1);
        // the chain was asked on that connection, and before anything was taken
        assert.deepStrictEqual(
          a.socket.sent.map(({ method }) => method),
          ["eth_chainId", "eth_subscribe"],
        );
        a.push(1);
        yield* until(() => seen.length === 1);
      }).pipe(over(a.connector));
    }),
  );

  it.effect("a question that its connection lost is no failure of the subscription", () =>
    Effect.gen(function* () {
      const lost = new TransportError.TransportError({
        reason: { _tag: "ConnectionLost" },
        message: "The socket closed before the node answered",
      });
      // more often than one question is asked again
      let left = 6;
      const byHand = Transport.fromLayer(
        Layer.mergeAll(
          Layer.succeed(Transport.Transport)({
            request: () =>
              Effect.suspend(() => (left-- > 0 ? Effect.fail(lost) : Effect.succeed("0x1"))),
          }),
          Layer.succeed(Transport.Subscriptions)({
            subscribe: () => Stream.make(header(7)),
            opened: () => Stream.make({ id: "0x1", items: Stream.make(header(7)) }),
          }),
        ),
      );
      const heads = yield* Eth.subscribe.newHeads().pipe(
        Stream.map((head) => head.number),
        Stream.runCollect,
        over(byHand),
        Effect.forkChild,
      );
      yield* TestClock.adjust("20 seconds");
      assert.deepStrictEqual(yield* Fiber.join(heads), [7n]);
    }),
  );

  it.effect("a subscription on another chain fails, and is not taken", () =>
    Effect.gen(function* () {
      const a = pusher("a");
      const error = yield* Eth.subscribe
        .newHeads()
        .pipe(Stream.runDrain, Effect.flip, over(a.connector, 10));
      assert.strictEqual(
        error.message,
        "The transport custom given for Chain 10 (chain 10) is on chain 1",
      );
      assert.strictEqual(a.subscribed(), 0);
    }),
  );

  it.effect("and so does one of a member of several", () =>
    Effect.gen(function* () {
      const [a, b] = [node(Effect.succeed("0xa")), pusher("b")];
      const error = yield* Eth.subscribe
        .newHeads()
        .pipe(
          Stream.runDrain,
          Effect.flip,
          over(Transport.fallback([a.connector, b.connector]), 10),
        );
      assert.strictEqual(
        error.message,
        "The transport custom given for Chain 10 (chain 10) is on chain 1",
      );
      assert.strictEqual(b.subscribed(), 0);
    }),
  );

  it.effect("and one that is written by hand", () =>
    Effect.gen(function* () {
      const byHand = Transport.fromLayer(
        Layer.mergeAll(
          Layer.succeed(Transport.Transport)({ request: () => Effect.succeed("0x1") }),
          Layer.succeed(Transport.Subscriptions)({
            subscribe: () => Stream.make({ number: "0x1" }),
            opened: () => Stream.make({ id: "0x1", items: Stream.make({ number: "0x1" }) }),
          }),
        ),
      );
      const heads = yield* Stream.runDrain(Eth.subscribe.newHeads()).pipe(
        Effect.flip,
        over(byHand, 10),
      );
      const blocks = yield* Stream.runDrain(Block.watch).pipe(Effect.flip, over(byHand, 10));
      for (const { message } of [heads, blocks]) {
        assert.strictEqual(
          message,
          "The transport custom given for Chain 10 (chain 10) is on chain 1",
        );
      }
    }),
  );
});
