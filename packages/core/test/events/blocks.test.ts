import { assert, describe } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { RpcError, Transport, TransportError } from "../../src/index.ts";
import * as Blocks from "../../src/events/blocks.ts";
import * as MockChain from "../harness/mockChain.ts";
import { it } from "./unit.ts";

const over = (node: MockChain.MockChain) =>
  Effect.provideService(Transport.Transport, node.transport);

/** The blocks of a chain, as a watcher remembers them. */
const blocks = (node: MockChain.MockChain, ...numbers: ReadonlyArray<number>): Blocks.Blocks =>
  numbers.map((number) => {
    const { hash } = node.at(number);
    return { number: BigInt(number), hash };
  });

describe("a block read by its hash", () => {
  const refusal = RpcError.fromWire({ code: -32000, message: "unknown block" });

  it.effect("is not read when the chain replaced it: the refusal of the node is no failure", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const [gone] = blocks(node, 5);
      node.reorg(1);
      const read = yield* Blocks.onChain(gone!, Effect.fail(refusal)).pipe(over(node));
      assert.isUndefined(read);
    }),
  );

  /** A read that the node refuses as many times, then answers. */
  const refusedFor = (times: number, error = refusal) => {
    let reads = 0;
    return {
      reads: () => reads,
      read: Effect.suspend(() =>
        ++reads > times ? Effect.succeed("logs") : Effect.fail<Transport.Error>(error),
      ),
    };
  };

  it.effect("is asked for again when the node that was asked does not have it yet", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const [last] = blocks(node, 5);
      const { read, reads } = refusedFor(2);
      const fiber = yield* Effect.forkChild(Blocks.onChain(last!, read).pipe(over(node)));
      yield* TestClock.adjust("249 millis");
      assert.strictEqual(reads(), 1);
      yield* TestClock.adjust("501 millis");
      assert.strictEqual(yield* Fiber.join(fiber), "logs");
      assert.strictEqual(reads(), 3);
    }),
  );

  it.effect("is given up when the chain replaces it while it is waited for", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const [last] = blocks(node, 5);
      const { read, reads } = refusedFor(9);
      const fiber = yield* Effect.forkChild(Blocks.onChain(last!, read).pipe(over(node)));
      yield* TestClock.adjust("100 millis");
      node.reorg(1);
      yield* TestClock.adjust("150 millis");
      assert.isUndefined(yield* Fiber.join(fiber));
      assert.strictEqual(reads(), 2);
    }),
  );

  it.effect("fails with the refusal when it lasts and the block is still on the chain", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const [last] = blocks(node, 5);
      const { read, reads } = refusedFor(99);
      const fiber = yield* Effect.forkChild(
        Blocks.onChain(last!, read).pipe(Effect.flip, over(node)),
      );
      yield* TestClock.adjust("59 seconds");
      assert.isUndefined(fiber.pollUnsafe());
      yield* TestClock.adjust("2 seconds");
      assert.strictEqual(yield* Fiber.join(fiber), refusal);
      // after 250 ms and 500 ms, then each second
      assert.strictEqual(reads(), 63);
    }),
  );

  it.effect("is waited for, then taken for replaced, when the node has none at its height", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const [last] = blocks(node, 5);
      // the chain went back to block 4
      node.reorg(1, 0);
      const { read, reads } = refusedFor(9);
      const fiber = yield* Effect.forkChild(Blocks.onChain(last!, read).pipe(over(node)));
      yield* TestClock.adjust("59 seconds");
      assert.isUndefined(fiber.pollUnsafe());
      yield* TestClock.adjust("2 seconds");
      assert.isUndefined(yield* Fiber.join(fiber));
      assert.strictEqual(reads(), 1);
    }),
  );

  it.effect("fails at once when no block changes the refusal", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const [last] = blocks(node, 5);
      for (const [code, message, status] of [
        [-32005, "limit exceeded"],
        [-32000, "rate limit exceeded"],
        [-32601, "the method eth_getLogs does not exist"],
        [-32004, "method not supported"],
        [-32600, "invalid request"],
        [-32700, "parse error"],
        [-32602, "Archive requests require a personal token", 403],
      ] as const) {
        const error = RpcError.fromWire({ code, message }, status && { status });
        const { read, reads } = refusedFor(9, error);
        const failure = yield* Blocks.onChain(last!, read).pipe(Effect.flip, over(node));
        assert.strictEqual(failure, error);
        assert.strictEqual(reads(), 1);
      }
    }),
  );

  it.effect("is waited for with any answer that a node may give of a block it does not have", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const [last] = blocks(node, 5);
      for (const [code, message] of [
        [-32000, "header not found"],
        [-32001, "block not found"],
        [-32602, "requested block range is in the future"],
        [-32603, "internal error"],
        [-39001, "Unknown block"],
      ] as const) {
        const { read } = refusedFor(8, RpcError.fromWire({ code, message }));
        const fiber = yield* Effect.forkChild(Blocks.onChain(last!, read).pipe(over(node)));
        yield* TestClock.adjust("7 seconds");
        assert.strictEqual(yield* Fiber.join(fiber), "logs", message);
      }
    }),
  );

  it.effect("fails when the connection goes after a refusal: that is no block replaced", () =>
    Effect.gen(function* () {
      const none = MockChain.make({ length: 3 });
      const [last] = blocks(MockChain.make({ length: 6 }), 5);
      const lost = new TransportError.TransportError({
        reason: { _tag: "ConnectionLost" },
        message: "lost",
      });
      let reads = 0;
      const read = Effect.suspend(() => Effect.fail(reads++ === 0 ? refusal : lost));
      const fiber = yield* Effect.forkChild(
        Blocks.onChain(last!, read).pipe(Effect.flip, over(none)),
      );
      yield* TestClock.adjust("2 seconds");
      assert.isUndefined(fiber.pollUnsafe());
      // the node has the block now, and is asked for its logs again
      none.mine(3);
      yield* TestClock.adjust("2 seconds");
      assert.strictEqual(yield* Fiber.join(fiber), lost);
    }),
  );

  it.effect("asks nothing more when the block is read", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const [last] = blocks(node, 5);
      assert.strictEqual(
        yield* Blocks.onChain(last!, Effect.succeed("logs")).pipe(over(node)),
        "logs",
      );
      assert.deepStrictEqual(node.calls, []);
    }),
  );
});

describe("the number of a block", () => {
  it.effect("is known without asking for a number", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const numbers = yield* Effect.all([
        Blocks.numberOf(4n),
        Blocks.numberOf({ blockNumber: 3n }),
      ]).pipe(over(node));
      assert.deepStrictEqual(numbers, [4n, 3n]);
      assert.deepStrictEqual(node.calls, []);
    }),
  );

  it.effect("is read for the latest block, with the smaller request, and for a hash", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const { hash } = node.at(2);
      const numbers = yield* Effect.all([
        Blocks.numberOf("latest"),
        Blocks.numberOf({ blockHash: hash }),
      ]).pipe(over(node));
      assert.deepStrictEqual(numbers, [5n, 2n]);
      assert.deepStrictEqual(node.calls, [
        ["eth_blockNumber"],
        ["eth_getBlockByHash", hash, false],
      ]);
    }),
  );

  it.effect("fails when the node does not have the block", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const unknown = MockChain.hashOf(3, 7);
      const error = yield* Effect.flip(Blocks.numberOf({ blockHash: unknown })).pipe(over(node));
      assert.deepStrictEqual(
        [error._tag, error.message],
        ["TransportError", `The node has no block ${unknown}`],
      );
    }),
  );
});
