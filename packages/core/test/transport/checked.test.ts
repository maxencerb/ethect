import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, Result, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Block, RpcError, Transport, TransportError } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { reasonOf } from "../harness/reasonOf.ts";
import { askedOnce } from "../harness/askedOnce.ts";
import { chain } from "../harness/chains.ts";
import { pusher, until } from "../harness/pushers.ts";

const down = new TransportError.TransportError({
  reason: { _tag: "Unreachable" },
  message: "The node is down",
});

interface Node {
  chainId: Effect.Effect<unknown, Transport.Error>;
  /** What it was asked, in order. */
  readonly asked: Array<string>;
  readonly connector: Transport.Connector;
}

/** A node that says its chain as `chainId` does, and answers `0x7` to the rest. */
const node = (chainId: Effect.Effect<unknown, Transport.Error>) => {
  const self: Node = {
    chainId,
    asked: [],
    connector: Transport.fromLayer(
      Layer.succeed(Transport.Transport)({
        request: (method) =>
          Effect.suspend((): Effect.Effect<unknown, Transport.Error> => {
            self.asked.push(method);
            return method === "eth_chainId" ? self.chainId : Effect.succeed("0x7");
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
      yield* Transport.chainId.pipe(over(a.connector));
      assert.deepStrictEqual(a.asked, []);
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
            "The transport custom given for chain 1 is on chain 8453",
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

  it.effect("a question that had no answer is asked again by the next request", () =>
    Effect.gen(function* () {
      const a = node(Effect.fail(down));
      yield* Effect.gen(function* () {
        // nothing is sent to a node nobody knows the chain of, and no read is given
        assert.strictEqual(yield* Effect.flip(send), down);
        assert.strictEqual(yield* Effect.flip(Eth.blockNumber()), down);
        assert.notInclude(a.asked, "eth_sendRawTransaction");
        a.chainId = Effect.succeed("0x1");
        assert.strictEqual(yield* send, "0x7");
      }).pipe(askedOnce, over(a.connector));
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

describe("the chain of a transport that pushes", () => {
  it.effect("a subscription on another chain fails, and is not taken", () =>
    Effect.gen(function* () {
      const a = pusher("a");
      const error = yield* Eth.subscribe
        .newHeads()
        .pipe(Stream.runDrain, Effect.flip, over(a.connector, 10));
      assert.strictEqual(error.message, "The transport custom given for chain 10 is on chain 1");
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
      assert.strictEqual(error.message, "The transport custom given for chain 10 is on chain 1");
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
        assert.strictEqual(message, "The transport custom given for chain 10 is on chain 1");
      }
    }),
  );
});
