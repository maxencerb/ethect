import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { RpcError, Transport, TransportError } from "../../src/index.ts";
import * as Blocks from "../../src/events/blocks.ts";
import * as MockChain from "../harness/mockChain.ts";

const over = (node: MockChain.MockChain) =>
  Effect.provideService(Transport.Transport, node.transport);

/** The blocks of a chain, as a watcher remembers them. */
const blocks = (node: MockChain.MockChain, ...numbers: ReadonlyArray<number>): Blocks.Blocks =>
  numbers.map((number) => {
    const { hash } = node.at(number);
    return { number: BigInt(number), hash };
  });

const asked = (node: MockChain.MockChain) => node.calls.map(([, block]) => block);

describe("the blocks a watcher of events remembers", () => {
  it("are kept in order, and a height keeps the block it has", () => {
    const node = MockChain.make({ length: 6 });
    const block = (number: number) => blocks(node, number)[0]!;
    const [two, three, four] = [block(2), block(3), block(4)];
    assert.deepStrictEqual(Blocks.remember([two], four), [two, four]);
    assert.deepStrictEqual(Blocks.remember([two, four], three), [two, three, four]);
    assert.deepStrictEqual(Blocks.remember([three], two), [two, three]);
    const other = { number: 3n, hash: MockChain.hashOf(3, 9) };
    assert.deepStrictEqual(Blocks.remember([two, three], other), [two, three]);
  });

  it.effect("all stand when a head follows the last one, and nothing is asked", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const known = blocks(node, 3, 4);
      assert.deepStrictEqual(yield* Blocks.settle(known, node.at(5)).pipe(over(node)), {
        standing: known,
        replacedFrom: undefined,
      });
      assert.deepStrictEqual(node.calls, []);
    }),
  );

  it.effect("those after its parent are replaced when a head follows an earlier one", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const known = blocks(node, 2, 3, 4, 5);
      node.reorg(2);
      // the first block of the new chain follows block 3
      assert.deepStrictEqual(yield* Blocks.settle(known, node.at(4)).pipe(over(node)), {
        standing: known.slice(0, 2),
        replacedFrom: 4n,
      });
      assert.deepStrictEqual(node.calls, []);
    }),
  );

  it.effect("change nothing for a head that is one of them", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const known = blocks(node, 2, 3, 4, 5);
      assert.deepStrictEqual(yield* Blocks.settle(known, node.at(3)).pipe(over(node)), {
        standing: known,
        replacedFrom: undefined,
      });
    }),
  );

  it.effect(
    "are asked for again, from the last one back, when the parent of a head was never given",
    () =>
      Effect.gen(function* () {
        const node = MockChain.make({ length: 6 });
        const known = blocks(node, 2, 3, 4, 5);
        // the stream of blocks started over far ahead: the last block remembered is still there
        node.mine(300);
        assert.deepStrictEqual(yield* Blocks.settle(known, node.at()).pipe(over(node)), {
          standing: known,
          replacedFrom: undefined,
        });
        assert.deepStrictEqual(asked(node), ["0x5"]);
      }),
  );

  it.effect(
    "stand up to the first one that changed, when the chain did while nothing was given",
    () =>
      Effect.gen(function* () {
        const node = MockChain.make({ length: 6 });
        const known = blocks(node, 2, 3, 4, 5);
        node.reorg(2);
        node.mine(300);
        assert.deepStrictEqual(yield* Blocks.settle(known, node.at()).pipe(over(node)), {
          standing: known.slice(0, 2),
          replacedFrom: 4n,
        });
        assert.deepStrictEqual(asked(node), ["0x5", "0x4", "0x3"]);
      }),
  );

  it.effect("when none is on the chain, are replaced from as far back as a reorg is followed", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 103 });
      const known = blocks(node, 100, 101, 102);
      node.reorg(4);
      node.mine(300);
      // nothing says where the chain changed: 64 blocks, counted from the oldest one remembered
      assert.deepStrictEqual(yield* Blocks.settle(known, node.at()).pipe(over(node)), {
        standing: [],
        replacedFrom: 36n,
      });
    }),
  );

  it.effect("are waited for when the node does not have them yet: they were not replaced", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 303 });
      const known = blocks(node, 300, 301, 302);
      const behind = MockChain.make({ length: 290 });
      const settling = yield* Effect.forkChild(
        Blocks.settle(known, behind.at()).pipe(over(behind)),
      );
      yield* TestClock.adjust("59 seconds");
      assert.isUndefined(settling.pollUnsafe());
      behind.mine(20);
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(yield* Fiber.join(settling), {
        standing: known,
        replacedFrom: undefined,
      });
    }),
  );

  it.effect("fail when the node never gets to them", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 303 });
      const known = blocks(node, 300, 301, 302);
      const other = MockChain.make({ length: 21 });
      const settling = yield* Effect.forkChild(
        Blocks.settle(known, other.at()).pipe(Effect.flip, over(other)),
      );
      yield* TestClock.adjust("61 seconds");
      const error = yield* Fiber.join(settling);
      assert.deepStrictEqual(
        [error._tag, error.message],
        [
          "TransportError",
          "The node is at block 20, and block 302 was read before: it is behind, or it is another chain",
        ],
      );
    }),
  );

  it.effect("are replaced from the first block when the chain is shorter than that", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const known = blocks(node, 5);
      node.reorg(2);
      node.mine();
      assert.deepStrictEqual(yield* Blocks.settle(known, node.at()).pipe(over(node)), {
        standing: [],
        replacedFrom: 0n,
      });
    }),
  );

  it.effect("are none for the first head, and nothing is asked", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      assert.deepStrictEqual(yield* Blocks.settle([], node.at()).pipe(over(node)), {
        standing: [],
        replacedFrom: undefined,
      });
      assert.deepStrictEqual(node.calls, []);
    }),
  );

  it.effect(
    "say where a page that ended far back changed: at the block after the last that stands",
    () =>
      Effect.gen(function* () {
        const node = MockChain.make({ length: 40 });
        // the ends of two pages of the past: what is between them is not remembered
        const known = blocks(node, 9, 39);
        node.reorg(5);
        node.mine(300);
        assert.deepStrictEqual(yield* Blocks.settle(known, node.at()).pipe(over(node)), {
          standing: known.slice(0, 1),
          replacedFrom: 10n,
        });
      }),
  );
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

  it.effect("is read for a tag and for a hash", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const { hash } = node.at(2);
      const numbers = yield* Effect.all([
        Blocks.numberOf("latest"),
        Blocks.numberOf({ blockHash: hash }),
      ]).pipe(over(node));
      assert.deepStrictEqual(numbers, [5n, 2n]);
      assert.deepStrictEqual(node.calls, [
        ["eth_getBlockByNumber", "latest", false],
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
