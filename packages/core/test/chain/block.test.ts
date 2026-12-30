import { assert, describe, it } from "@effect/vitest";
import { Duration, Effect, Fiber, Latch, Layer, Option, Schedule, Stream, Tracer } from "effect";
import { TestClock } from "effect/testing";
import { Block, Transport, TransportError } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { chain } from "../harness/chains.ts";
import { cut } from "../harness/cut.ts";
import * as MockChain from "../harness/mockChain.ts";
import * as MockSocket from "../harness/mockSocket.ts";
import { alone } from "../harness/transports.ts";

/** Lets the other fibers run until `condition` holds. Everything here is in memory. */
const until = (condition: () => boolean) =>
  Effect.repeat(Effect.yieldNow, { until: () => condition() });

/** Watches the blocks in a fiber of its own, and notes each one. */
const watching = Effect.gen(function* () {
  const heads: Array<Block.Head> = [];
  const fiber = yield* Block.watch.pipe(
    Stream.runForEach((head) => Effect.sync(() => heads.push(head))),
    Effect.forkChild,
  );
  return { heads, stop: Fiber.interrupt(fiber), fiber };
});

const numbers = (heads: ReadonlyArray<Block.Head>) => heads.map((head) => Number(head.number));

/** Lets the other fibers run for a while: long enough for anything that is not waiting to be done. */
const settled = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, {
  discard: true,
});

/** Runs over a node that cannot push, asked every second unless told otherwise. */
const polling = (node: MockChain.MockChain, every: Duration.Input | "auto" = "1 second") =>
  Effect.provide(
    Layer.merge(
      Layer.succeed(Transport.Transport)(node.transport),
      Layer.succeed(Block.Interval)(every),
    ),
  );

const latestAsked = (node: MockChain.MockChain) => node.count("eth_getBlockByNumber", "latest");

describe("Block.watch, over a transport that cannot push", () => {
  it.effect("gives the latest block at once, then the new ones at every interval", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      yield* Effect.gen(function* () {
        const { heads } = yield* watching;
        yield* until(() => heads.length === 1);
        assert.deepStrictEqual(heads, [node.at(4)]);
        assert.deepStrictEqual(node.calls, [["eth_getBlockByNumber", "latest", false]]);

        node.mine();
        yield* TestClock.adjust("999 millis");
        assert.strictEqual(heads.length, 1);
        yield* TestClock.adjust("1 millis");
        yield* until(() => heads.length === 2);
        assert.deepStrictEqual(heads[1], node.at(5));
        // a head that did not move is asked for and gives nothing
        yield* TestClock.adjust("3 seconds");
        assert.strictEqual(heads.length, 2);
        assert.strictEqual(latestAsked(node), 5);
      }).pipe(polling(node));
    }),
  );

  it.effect("gives no base fee for a header that has none, as on a chain before London", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 1 });
      const head = yield* Stream.runHead(Block.watch).pipe(polling(node));
      assert.deepStrictEqual(head, Option.some(node.at(0)));
      assert.notProperty(Option.getOrThrow(head), "baseFeePerGas");
    }),
  );

  it.effect("skips no block: three mined between two polls are three heads, in order", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      yield* Effect.gen(function* () {
        const { heads } = yield* watching;
        yield* until(() => heads.length === 1);
        node.mine(3);
        yield* TestClock.adjust("1 second");
        yield* until(() => heads.length === 4);
        assert.deepStrictEqual(heads, [node.at(4), node.at(5), node.at(6), node.at(7)]);
        // the two in between were read by number, together
        assert.strictEqual(node.count("eth_getBlockByNumber", "0x5"), 1);
        assert.strictEqual(node.count("eth_getBlockByNumber", "0x6"), 1);
      }).pipe(polling(node));
    }),
  );

  it.effect("shows a reorg: the new blocks from the fork, the first on the common ancestor", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      yield* Effect.gen(function* () {
        const { heads } = yield* watching;
        yield* until(() => heads.length === 1);
        node.mine(2);
        yield* TestClock.adjust("1 second");
        yield* until(() => heads.length === 3);
        const ancestor = node.at(4);
        node.reorg(2, 3);
        yield* TestClock.adjust("1 second");
        yield* until(() => heads.length === 6);
        // 5 and 6 came twice: a watcher tells by the parent
        assert.deepStrictEqual(numbers(heads), [4, 5, 6, 5, 6, 7]);
        assert.deepStrictEqual(heads.slice(3), [node.at(5), node.at(6), node.at(7)]);
        assert.strictEqual(heads[3]!.parentHash, ancestor.hash);
        assert.notStrictEqual(heads[3]!.hash, heads[1]!.hash);
      }).pipe(polling(node));
    }),
  );

  it.effect("starts over from a head more than 256 blocks ahead, and reads none in between", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      yield* Effect.gen(function* () {
        const { heads } = yield* watching;
        yield* until(() => heads.length === 1);
        // as a process that slept: the chain went on without it
        node.mine(257);
        yield* TestClock.adjust("1 second");
        yield* until(() => heads.length === 2);
        assert.deepStrictEqual(heads, [node.at(4), node.at(261)]);
        // the head follows a block that was never given: what was derived is to be read again
        assert.notStrictEqual(heads[1]!.parentHash, heads[0]!.hash);
        assert.deepStrictEqual(
          node.calls.filter(([, block]) => block !== "latest"),
          [],
        );
        // and the stream goes on from there
        node.mine(2);
        yield* TestClock.adjust("1 second");
        yield* until(() => heads.length === 4);
        assert.deepStrictEqual(heads.slice(2), [node.at(262), node.at(263)]);
      }).pipe(polling(node));
    }),
  );

  it.effect.each([
    { blockTime: 12, pace: 4000, why: "half the block time is more than 4 s" },
    { blockTime: 2, pace: 1000, why: "half the block time" },
    { blockTime: 0, pace: 250, why: "half the block time is less than 250 ms" },
  ] as const)(
    "asks every $pace ms when blocks are $blockTime s apart, from the first pause: $why",
    ({ blockTime, pace }) =>
      Effect.gen(function* () {
        const node = MockChain.make({ length: 5, blockTime });
        yield* Effect.gen(function* () {
          const { heads } = yield* watching;
          yield* until(() => heads.length === 1);
          // one block says nothing of the pace: its parent is read, once, after it is given
          yield* until(() => node.count("eth_getBlockByHash") === 1);
          yield* settled;
          assert.deepStrictEqual(node.calls, [
            ["eth_getBlockByNumber", "latest", false],
            ["eth_getBlockByHash", node.at(3).hash, false],
          ]);
          node.mine();
          yield* TestClock.adjust(Duration.millis(pace - 1));
          assert.strictEqual(latestAsked(node), 1);
          yield* TestClock.adjust("1 millis");
          yield* until(() => heads.length === 2);
          assert.strictEqual(latestAsked(node), 2);
          // then half the time between the last two
          yield* TestClock.adjust(Duration.millis(pace));
          assert.strictEqual(latestAsked(node), 3);
          assert.strictEqual(node.count("eth_getBlockByHash"), 1);
        }).pipe(polling(node, "auto"));
      }),
  );

  it.effect("asks every 4 s until a second block is polled when the parent cannot be read", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5, blockTime: 2 });
      let refused = 0;
      const refusing = Transport.Transport.of({
        request: (method, params) =>
          method === "eth_getBlockByHash"
            ? Effect.fail(
                new TransportError.TransportError({
                  reason: { _tag: "Unreachable" },
                  message: (++refused, "down"),
                }),
              )
            : node.transport.request(method, params),
      });
      yield* Effect.gen(function* () {
        const { heads } = yield* watching;
        yield* until(() => heads.length === 1);
        yield* until(() => refused === 1);
        yield* settled;
        // the watch goes on, at the slowest pace
        node.mine();
        yield* TestClock.adjust("3999 millis");
        assert.strictEqual(latestAsked(node), 1);
        yield* TestClock.adjust("1 millis");
        yield* until(() => heads.length === 2);
        yield* TestClock.adjust("1 second");
        assert.strictEqual(latestAsked(node), 3);
        assert.strictEqual(refused, 1);
      }).pipe(
        Effect.provide(
          Layer.merge(
            Layer.succeed(Transport.Transport)(refusing),
            Layer.succeed(Block.Interval)("auto"),
          ),
        ),
      );
    }),
  );

  it.effect.each([
    { blockTime: "12 seconds", pace: 4000, why: "half of it is more than 4 s" },
    { blockTime: "2 seconds", pace: 1000, why: "half of it" },
    { blockTime: "250 millis", pace: 250, why: "half of it is less than 250 ms" },
  ] as const)(
    "starts at $pace ms on a chain that says its blocks come every $blockTime: $why",
    ({ blockTime, pace }) =>
      Effect.gen(function* () {
        // the blocks of the node are 8 s apart: what the chain says is what the watch starts with
        const node = MockChain.make({ length: 5, blockTime: 8 });
        const onChain = Transport.layer(
          chain(1, { blockTime: Duration.fromInputUnsafe(blockTime) }).pipe(
            Transport.fromLayer(Layer.succeed(Transport.Transport)(node.transport)),
          ),
        );
        yield* Effect.gen(function* () {
          const { heads } = yield* watching;
          yield* until(() => heads.length === 1);
          yield* settled;
          // the parent of the first block is not read: the chain said the pace
          assert.strictEqual(node.count("eth_getBlockByHash"), 0);
          yield* TestClock.adjust(Duration.millis(pace - 1));
          assert.strictEqual(latestAsked(node), 1);
          yield* TestClock.adjust("1 millis");
          assert.strictEqual(latestAsked(node), 2);
          // no second block yet: still the pace of the chain
          yield* TestClock.adjust(Duration.millis(pace));
          assert.strictEqual(latestAsked(node), 3);
          // two blocks are known: the pace is half the time between them, 4 s here
          node.mine();
          yield* TestClock.adjust(Duration.millis(pace));
          yield* until(() => heads.length === 2);
          const asked = latestAsked(node);
          yield* TestClock.adjust("3999 millis");
          assert.strictEqual(latestAsked(node), asked);
          yield* TestClock.adjust("1 millis");
          assert.strictEqual(latestAsked(node), asked + 1);
        }).pipe(Effect.provide(onChain), Effect.provideService(Block.Interval, "auto"));
      }),
  );

  it.effect("reads no parent when the interval is set: the pace is the interval", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      yield* Effect.gen(function* () {
        const { heads } = yield* watching;
        yield* until(() => heads.length === 1);
        yield* TestClock.adjust("1 second");
        assert.strictEqual(latestAsked(node), 2);
        assert.strictEqual(node.count("eth_getBlockByHash"), 0);
      }).pipe(polling(node));
    }),
  );

  it.effect("is one poller for all who watch, started by the first and stopped by the last", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      yield* Effect.gen(function* () {
        const [first, second] = yield* Effect.all([watching, watching]);
        yield* until(() => first.heads.length === 1 && second.heads.length === 1);
        assert.strictEqual(latestAsked(node), 1);

        node.mine();
        yield* TestClock.adjust("1 second");
        yield* until(() => first.heads.length === 2 && second.heads.length === 2);
        assert.deepStrictEqual(first.heads, second.heads);
        assert.strictEqual(latestAsked(node), 2);

        // one who comes later has the latest block at once, and the node is not asked for it
        const third = yield* watching;
        yield* until(() => third.heads.length === 1);
        assert.deepStrictEqual(third.heads, [node.at(5)]);
        assert.strictEqual(latestAsked(node), 2);

        // the poller goes on while one watches
        yield* first.stop;
        yield* second.stop;
        yield* TestClock.adjust("1 second");
        assert.strictEqual(latestAsked(node), 3);
        // and stops with the last
        yield* third.stop;
        yield* TestClock.adjust("10 seconds");
        assert.strictEqual(latestAsked(node), 3);

        // the next watcher starts it again, from the latest block
        node.mine(4);
        const fourth = yield* watching;
        yield* until(() => fourth.heads.length === 1);
        assert.deepStrictEqual(fourth.heads, [node.at(9)]);
      }).pipe(polling(node));
    }),
  );

  it.effect.each([{ stops: "its timer" }, { stops: "its read" }])(
    "is polled again for the next watcher, when the request that polled was cut in $stops",
    ({ stops }) =>
      Effect.gen(function* () {
        const node = MockChain.make({ length: 5 });
        let isCut = stops === "its read";
        const transport = Transport.Transport.of({
          request: (method, params) =>
            Effect.suspend(() => (isCut ? Effect.never : node.transport.request(method, params))),
        });
        yield* Effect.gen(function* () {
          yield* cut(Stream.runDrain(Block.watch));
          yield* settled;
          isCut = false;
          // its next poll is a second away, and five seconds late
          yield* TestClock.adjust("6 seconds");
          const { heads, stop } = yield* watching;
          yield* until(() => heads.length === 1);
          node.mine();
          yield* TestClock.adjust("1 second");
          yield* until(() => heads.length === 2);
          assert.deepStrictEqual(heads, [node.at(4), node.at(5)]);
          yield* stop;
          const asked = node.calls.length;
          yield* TestClock.adjust("10 seconds");
          assert.strictEqual(node.calls.length, asked);
        }).pipe(polling({ ...node, transport }));
      }),
  );

  it.effect("goes on for whoever watches a node that is slow, and stops with them", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      const transport = Transport.Transport.of({
        request: (method, params) =>
          Effect.delay(
            Effect.suspend(() => node.transport.request(method, params)),
            "8 seconds",
          ),
      });
      yield* Effect.gen(function* () {
        const first = yield* watching;
        yield* TestClock.adjust("6 seconds");
        // the first poll is late: this one asks for itself
        const second = yield* watching;
        yield* TestClock.adjust("2 seconds");
        yield* until(() => first.heads.length === 1);
        assert.strictEqual(second.heads.length, 0);
        yield* TestClock.adjust("6 seconds");
        yield* until(() => second.heads.length === 1);
        yield* first.stop;
        yield* second.stop;
        const asked = node.calls.length;
        yield* TestClock.adjust("30 seconds");
        assert.strictEqual(node.calls.length, asked);
      }).pipe(polling({ ...node, transport }));
    }),
  );

  it.effect("is paced by the watcher that starts it, each time it starts", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      const run = Effect.provideService(Transport.Transport, node.transport);
      const every = (interval: Duration.Input) => Effect.provideService(Block.Interval, interval);
      yield* Effect.gen(function* () {
        const first = yield* watching.pipe(every("1 second"));
        // one who joins does not change the pace of the poller that runs
        const second = yield* watching.pipe(every("10 seconds"));
        yield* until(() => first.heads.length === 1 && second.heads.length === 1);
        yield* TestClock.adjust("2 seconds");
        assert.strictEqual(latestAsked(node), 3);
        yield* first.stop;
        yield* second.stop;

        const third = yield* watching.pipe(every("10 seconds"));
        yield* until(() => third.heads.length === 1);
        assert.strictEqual(latestAsked(node), 4);
        yield* TestClock.adjust("9 seconds");
        assert.strictEqual(latestAsked(node), 4);
        yield* TestClock.adjust("1 second");
        assert.strictEqual(latestAsked(node), 5);
      }).pipe(run);
    }),
  );

  it.effect("asks under no span: its requests are not those of the watcher that started it", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      const spans: Array<Tracer.Span> = [];
      const native = yield* Tracer.Tracer;
      const recording = Tracer.make({
        span: (options) => {
          const span = native.span(options);
          spans.push(span);
          return span;
        },
      });
      const named = (name: string) => spans.filter((span) => span.name === name);
      const parentOf = (span: Tracer.Span) =>
        Option.map(span.parent, (parent) => (parent._tag === "Span" ? parent.name : parent.spanId));

      yield* Effect.gen(function* () {
        // the first watcher starts the poller from inside a span, and leaves
        const first = yield* watching.pipe(Effect.withSpan("a request of the app"));
        yield* until(() => first.heads.length === 1);
        // a call made there is under that span: the tracer does see parents
        yield* Eth.chainId().pipe(Effect.withSpan("a request of the app"));
        assert.deepStrictEqual(named("eth_chainId").map(parentOf), [
          Option.some("a request of the app"),
        ]);

        // the first block, the next ones, and the blocks read in between: none has a parent
        node.mine(3);
        yield* TestClock.adjust("1 second");
        yield* until(() => first.heads.length === 4);
        const asked = named("eth_getBlockByNumber");
        assert.strictEqual(asked.length, 4);
        assert.deepStrictEqual(asked.map(parentOf), Array(4).fill(Option.none()));
      }).pipe(polling(node), Effect.provideService(Tracer.Tracer, recording));
    }),
  );

  it.effect("fails with the transport's failure, which the next watcher does not inherit", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      const down = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The node is down",
      });
      let up = false;
      const transport = Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() => (up ? node.transport.request(method, params) : Effect.fail(down))),
      });
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Effect.flip(Stream.runHead(Block.watch)), down);
        up = true;
        assert.deepStrictEqual(yield* Stream.runHead(Block.watch), Option.some(node.at(4)));
      }).pipe(Effect.provideService(Transport.Transport, transport));
    }),
  );

  it.effect("fails every watcher with the transport's failure, and the next one starts again", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      const down = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The node is down",
      });
      let up = true;
      const transport = Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() => (up ? node.transport.request(method, params) : Effect.fail(down))),
      });
      yield* Effect.gen(function* () {
        const [first, second] = yield* Effect.all([watching, watching]);
        yield* until(() => first.heads.length === 1 && second.heads.length === 1);
        up = false;
        yield* TestClock.adjust("1 second");
        assert.strictEqual(yield* Effect.flip(Fiber.join(first.fiber)), down);
        assert.strictEqual(yield* Effect.flip(Fiber.join(second.fiber)), down);
        up = true;
        node.mine();
        assert.deepStrictEqual(yield* Stream.runHead(Block.watch), Option.some(node.at(5)));
      }).pipe(
        Effect.provide(
          Layer.merge(
            Layer.succeed(Transport.Transport)(transport),
            Layer.succeed(Block.Interval)("1 second"),
          ),
        ),
      );
    }),
  );

  it.effect("is each transport's own", () =>
    Effect.gen(function* () {
      const mainnet = MockChain.make({ length: 5 });
      const base = MockChain.make({ length: 9 });
      const [onMainnet, onBase] = yield* Effect.all([
        Stream.runHead(Block.watch).pipe(polling(mainnet)),
        Stream.runHead(Block.watch).pipe(polling(base)),
      ]);
      assert.deepStrictEqual(
        [onMainnet, onBase],
        [Option.some(mainnet.at(4)), Option.some(base.at(8))],
      );
    }),
  );
});

/** A node that pushes its new heads over a socket, when a test says so. */
const pushing = (
  node: MockChain.MockChain,
  options: {
    readonly refuses?: boolean;
    /** The node answers `eth_subscribe` when the test says so, and not before. */
    readonly holds?: boolean;
    readonly socket?: Transport.SocketOptions;
  } = {},
) => {
  let subscriptions = 0;
  const held: Array<{ readonly id: unknown }> = [];
  const socket = MockSocket.make((message) => {
    const answer = (result: unknown) => ({ jsonrpc: "2.0", id: message.id, result });
    if (message.method === "eth_unsubscribe") return answer(true);
    if (message.method !== "eth_subscribe")
      return answer(node.answer(message.method, message.params));
    if (options.holds === true) return void held.push(message);
    return options.refuses === true
      ? { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } }
      : answer(`0xsub${++subscriptions}`);
  });
  return {
    socket,
    /** Answers the `eth_subscribe` that waits: from then on the node has the subscription. */
    answer: () =>
      socket.push({ jsonrpc: "2.0", id: held.shift()!.id, result: `0xsub${++subscriptions}` }),
    /** What the watcher sent, in order: the methods, and the block of a request for one. */
    asked: () =>
      socket.sent.map(({ method, params }) =>
        method === "eth_getBlockByNumber" ? `${method}(${params[0]})` : method,
      ),
    /** Pushes the head of the chain, or the block at a height, to the subscription of the moment. */
    push: (number?: number) =>
      socket.push({
        jsonrpc: "2.0",
        method: "eth_subscription",
        params: { subscription: `0xsub${subscriptions}`, result: node.wireAt(number) },
      }),
    sent: (method: string) => socket.sent.filter((message) => message.method === method).length,
    run: Effect.provide(alone(Transport.ipc(options.socket)).pipe(Layer.provide(socket.layer))),
  };
};

describe("Block.watch, over a transport that pushes", () => {
  it.effect("gives the latest block at once, then each head the node pushes", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      const { push, sent, run } = pushing(node);
      yield* Effect.gen(function* () {
        const { heads } = yield* watching;
        yield* until(() => heads.length === 1 && sent("eth_subscribe") === 1);
        assert.deepStrictEqual(heads, [node.at(4)]);
        for (const _ of [1, 2, 3]) {
          node.mine();
          push();
        }
        yield* until(() => heads.length === 4);
        assert.deepStrictEqual(heads, [node.at(4), node.at(5), node.at(6), node.at(7)]);
        // nothing is polled: the one block asked for is the first
        yield* TestClock.adjust("1 minute");
        assert.strictEqual(latestAsked(node), 1);
      }).pipe(run);
    }),
  );

  it.effect("is one subscription for all who watch, ended when the last one stops", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      const { push, sent, run } = pushing(node);
      yield* Effect.gen(function* () {
        const [first, second] = yield* Effect.all([watching, watching]);
        yield* until(() => first.heads.length === 1 && second.heads.length === 1);
        yield* until(() => sent("eth_subscribe") === 1);
        node.mine();
        push();
        yield* until(() => first.heads.length === 2 && second.heads.length === 2);
        assert.deepStrictEqual(first.heads, second.heads);
        assert.strictEqual(sent("eth_subscribe"), 1);
        assert.strictEqual(latestAsked(node), 1);

        yield* first.stop;
        node.mine();
        push();
        yield* until(() => second.heads.length === 3);
        assert.strictEqual(sent("eth_unsubscribe"), 0);
        yield* second.stop;
        yield* until(() => sent("eth_unsubscribe") === 1);
        assert.strictEqual(sent("eth_subscribe"), 1);
      }).pipe(run);
    }),
  );

  it.effect("is joined however long the node had no block to push", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      const { sent, run } = pushing(node);
      yield* Effect.gen(function* () {
        const first = yield* watching;
        yield* until(() => first.heads.length === 1 && sent("eth_subscribe") === 1);
        // a subscription is not late, as a poller that has not asked for so long is
        yield* TestClock.adjust("1 hour");
        const second = yield* watching;
        yield* until(() => second.heads.length === 1);
        yield* settled;
        assert.deepStrictEqual(second.heads, [node.at(4)]);
        assert.strictEqual(sent("eth_subscribe"), 1);
        assert.strictEqual(latestAsked(node), 1);
      }).pipe(run);
    }),
  );

  it.effect("keeps 4,096 blocks for a slow reader, who starts over from the oldest of them", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 1 });
      const { push, sent, run } = pushing(node);
      const pushed = 5_000;
      yield* Effect.gen(function* () {
        const slow = Latch.makeUnsafe(false);
        const heads: Array<bigint> = [];
        yield* Block.watch.pipe(
          Stream.runForEach(({ number }) =>
            Effect.andThen(
              Effect.sync(() => heads.push(number)),
              slow.await,
            ),
          ),
          Effect.forkChild,
        );
        const quick = yield* watching;
        yield* until(() => heads.length === 1 && sent("eth_subscribe") === 1);
        for (let block = 0; block < pushed; block++) {
          node.mine();
          push();
        }
        yield* until(() => quick.heads.length === pushed + 1);
        slow.openUnsafe();
        yield* until(() => heads.at(-1) === BigInt(pushed));
        assert.deepStrictEqual(heads.slice(0, 2), [0n, BigInt(pushed - 2 ** 12 + 1)]);
        assert.strictEqual(heads.length, 1 + 2 ** 12);
        // whoever is fast has them all
        assert.isTrue(quick.heads.every(({ number }, index) => number === BigInt(index)));
      }).pipe(run);
    }),
  );

  it.effect("reads the blocks before a head pushed further ahead", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      const { push, sent, run } = pushing(node);
      yield* Effect.gen(function* () {
        const { heads } = yield* watching;
        yield* until(() => heads.length === 1 && sent("eth_subscribe") === 1);
        // the node pushes only the last of three
        node.mine(3);
        push();
        yield* until(() => heads.length === 4);
        assert.deepStrictEqual(numbers(heads), [4, 5, 6, 7]);
      }).pipe(run);
    }),
  );

  it.effect("after a reorg pushed as one head, gives the new blocks from the fork", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      const { push, sent, run } = pushing(node);
      yield* Effect.gen(function* () {
        const { heads } = yield* watching;
        yield* until(() => heads.length === 1 && sent("eth_subscribe") === 1);
        node.mine(2);
        push(5);
        push(6);
        yield* until(() => heads.length === 3);
        node.reorg(2);
        push();
        yield* until(() => heads.length === 5);
        assert.deepStrictEqual(numbers(heads), [4, 5, 6, 5, 6]);
        assert.strictEqual(heads[3]!.parentHash, heads[0]!.hash);
      }).pipe(run);
    }),
  );

  it.effect("after a dropped connection, reads what was missed before going on", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      const { socket, push, sent, run } = pushing(node);
      yield* Effect.gen(function* () {
        const { heads } = yield* watching;
        yield* until(() => heads.length === 1 && sent("eth_subscribe") === 1);
        // a connection that lasted is replaced at once
        yield* TestClock.adjust("5 seconds");
        socket.drop();
        // mined while there was no connection: the node pushes none of them
        node.mine(3);
        yield* until(() => heads.length === 4 && sent("eth_subscribe") === 2);
        assert.deepStrictEqual(heads, [node.at(4), node.at(5), node.at(6), node.at(7)]);
        assert.strictEqual(socket.connections(), 2);
        // and the subscription of the new connection carries on
        node.mine();
        push();
        yield* until(() => heads.length === 5);
        assert.deepStrictEqual(heads[4], node.at(8));
      }).pipe(run);
    }),
  );

  it.effect("reads the latest block once the node has the subscription, and not before", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      const { socket, push, sent, answer, asked, run } = pushing(node, { holds: true });
      yield* Effect.gen(function* () {
        const { heads } = yield* watching;
        yield* until(() => sent("eth_subscribe") === 1);
        // The node has the request and has not answered. A block read now could be followed
        // by one that is neither read nor pushed: nothing is read, and no block is given.
        yield* settled;
        assert.deepStrictEqual(asked(), ["eth_subscribe"]);
        assert.deepStrictEqual(heads, []);
        // mined before the answer: it is the block that is read
        node.mine();
        answer();
        yield* until(() => heads.length === 1);
        assert.deepStrictEqual(heads, [node.at(5)]);
        assert.deepStrictEqual(asked(), ["eth_subscribe", "eth_getBlockByNumber(latest)"]);

        // The same on the connection that replaces it.
        yield* TestClock.adjust("5 seconds");
        socket.drop();
        node.mine(2);
        yield* until(() => sent("eth_subscribe") === 2);
        yield* settled;
        assert.deepStrictEqual(asked().slice(2), ["eth_subscribe"]);
        assert.strictEqual(heads.length, 1);
        node.mine();
        answer();
        yield* until(() => heads.length === 4);
        assert.deepStrictEqual(heads.slice(1), [node.at(6), node.at(7), node.at(8)]);
        assert.deepStrictEqual(asked().slice(2), [
          "eth_subscribe",
          "eth_getBlockByNumber(latest)",
          "eth_getBlockByNumber(0x6)",
          "eth_getBlockByNumber(0x7)",
        ]);
        // and what the node pushes from then on follows
        node.mine();
        push();
        yield* until(() => heads.length === 5);
        assert.deepStrictEqual(heads[4], node.at(9));
      }).pipe(run);
    }),
  );

  it.effect(
    "gives a block mined between the answer and the read once, and no older one after it",
    () =>
      Effect.gen(function* () {
        const node = MockChain.make({ length: 5 });
        const { push, sent, answer, run } = pushing(node, { holds: true });
        yield* Effect.gen(function* () {
          const { heads } = yield* watching;
          yield* until(() => sent("eth_subscribe") === 1);
          // The node answers, then mines two blocks and pushes them, before it is read: the
          // latest block is the second, and both pushes are behind it when they are taken.
          answer();
          node.mine();
          push();
          node.mine();
          push();
          yield* until(() => heads.length === 1);
          yield* settled;
          // the stream starts at the block that was read: the pushes are not blocks after it
          assert.deepStrictEqual(heads, [node.at(6)]);
          node.mine();
          push();
          yield* until(() => heads.length === 2);
          assert.deepStrictEqual(heads, [node.at(6), node.at(7)]);
        }).pipe(run);
      }),
  );

  it.effect("leaves what a connection could not finish to the next one", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      const { socket, push, sent, run } = pushing(node);
      yield* Effect.gen(function* () {
        const { heads, fiber } = yield* watching;
        yield* until(() => heads.length === 1 && sent("eth_subscribe") === 1);
        // The node pushes a head three blocks ahead, and the connection goes while the blocks
        // in between are asked for: the request fails, and the watcher does not.
        yield* TestClock.adjust("5 seconds");
        node.mine(3);
        push();
        socket.drop();
        yield* until(() => heads.length === 4 && sent("eth_subscribe") === 2);
        assert.deepStrictEqual(numbers(heads), [4, 5, 6, 7]);
        assert.isUndefined(fiber.pollUnsafe());
      }).pipe(run);
    }),
  );

  it.effect("fails as a transport does on a head the node pushes that does not read", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      const { socket, sent, run } = pushing(node);
      yield* Effect.gen(function* () {
        const { heads, fiber } = yield* watching;
        yield* until(() => heads.length === 1 && sent("eth_subscribe") === 1);
        socket.push({
          jsonrpc: "2.0",
          method: "eth_subscription",
          params: { subscription: "0xsub1", result: { number: "five" } },
        });
        const error = yield* Effect.flip(Fiber.join(fiber));
        assert.isTrue(error._tag === "TransportError" && error.reason._tag === "MalformedResponse");
        // the node does push: it is not polled for that
        yield* TestClock.adjust("1 minute");
        assert.strictEqual(latestAsked(node), 1);
      }).pipe(run);
    }),
  );

  it.effect("polls a node that refuses the subscription", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      const { sent, run } = pushing(node, { refuses: true });
      yield* Effect.gen(function* () {
        const { heads } = yield* watching;
        yield* until(() => heads.length === 1 && sent("eth_subscribe") === 1);
        node.mine(2);
        yield* TestClock.adjust("1 second");
        yield* until(() => heads.length === 3);
        assert.deepStrictEqual(heads, [node.at(4), node.at(5), node.at(6)]);
        assert.strictEqual(sent("eth_subscribe"), 1);
      }).pipe(run, Effect.provideService(Block.Interval, "1 second"));
    }),
  );

  it.effect("fails when the transport gives up on its connection", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      // no second attempt: the first one that fails is the last
      const { socket, run } = pushing(node, { socket: { reconnect: Schedule.recurs(0) } });
      socket.reachable = false;
      const error = yield* Effect.flip(Stream.runDrain(Block.watch)).pipe(run);
      assert.isTrue(error._tag === "TransportError" && error.reason._tag === "Unreachable");
    }),
  );
});
