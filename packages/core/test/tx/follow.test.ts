import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, Option, Result, Stream } from "effect";
import { TestClock } from "effect/testing";
import {
  type Address,
  Block,
  type Hash,
  RpcError,
  Signer,
  Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { dateSet, ways } from "../harness/dateSet.ts";
import { contentOf } from "../../src/internal/content.ts";
import { receiptOf } from "../../src/internal/inChain.ts";
import * as Lookout from "../../src/internal/lookout.ts";
import { within } from "../../src/transport/timeout.ts";
import { once } from "../../src/tx/wait/shared.ts";
import * as MockChain from "../harness/mockChain.ts";
import { scripted } from "./kit.ts";

// The cases a real node does not give on demand: an answer that is late, a node that has the
// block and not the receipt, a wait that is slower than the blocks. The node is scripted, and
// asked for its head every second of a clock the test moves.

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;
const hashOf = (byte: number) => `0x${byte.toString(16).padStart(2, "0").repeat(32)}` as Hash.Hash;
const A = hashOf(0xaa);

const hex = (value: number) => `0x${value.toString(16)}`;

/** A transaction of alice as a node sends it: in the pool, or in a block. */
const transaction = (hash: Hash.Hash, nonce: number, block?: MockChain.WireBlock) => ({
  hash,
  from: alice,
  to: bob,
  nonce: hex(nonce),
  gas: "0x5208",
  gasPrice: "0x1",
  value: "0x1",
  input: "0x",
  blockHash: block?.hash ?? null,
  blockNumber: block?.number ?? null,
  transactionIndex: block === undefined ? null : "0x0",
  r: "0x1",
  s: "0x1",
});

const receipt = (hash: Hash.Hash, block: MockChain.WireBlock) => ({
  transactionHash: hash,
  transactionIndex: "0x0",
  blockHash: block.hash,
  blockNumber: block.number,
  from: alice,
  to: bob,
  cumulativeGasUsed: "0x5208",
  gasUsed: "0x5208",
  logs: [],
  logsBloom: "0x",
  status: "0x1",
});

/** A node whose answers a test writes as it goes. What it does not answer, the chain does. */
const scriptedNode = (blockTime = 12) => {
  const chain = MockChain.make({ length: 3, blockTime });
  const asked: Array<string> = [];
  const state = {
    receipts: new Map<string, unknown>(),
    transactions: new Map<string, unknown>(),
    /** What each block holds, by its number. */
    blocks: new Map<number, ReadonlyArray<unknown>>(),
    count: 5,
    /** The block in which the count became that one: at those before it, it is still 5. */
    passedAt: 0,
    /** What the node says took a nonce. By default it has no such method. */
    named: undefined as undefined | ((from: unknown, nonce: unknown) => unknown),
    /** What the count of an account at a numbered block fails with. */
    refusal: undefined as Transport.Error | undefined,
    /** What `eth_getBlockReceipts` answers. */
    blockReceipts: (_block: unknown): unknown => null,
    /** What it is refused with. */
    blockReceiptsRefusal: undefined as Transport.Error | undefined,
    /** The blocks of "safe" and "finalized", or what the node refuses the tag with. */
    tags: new Map<string, unknown>(),
    /** The height of the final block. By default the node has none. */
    final: undefined as undefined | (() => number),
    /** What the count of an account at the final block is answered with, in place of the count. */
    countAtFinal: undefined as undefined | Effect.Effect<unknown, Transport.Error>,
    /** Held before each receipt is answered, or what that is refused with. */
    gate: Effect.void as Effect.Effect<void, Transport.Error>,
    /** What happens on the chain right after a receipt is answered. */
    answered: Effect.void as Effect.Effect<void>,
    /** What happens on the chain right before the node says how far it is: its answer is late. */
    late: Effect.void as Effect.Effect<void>,
  };
  /** The blocks the count of the account was asked at, in order. */
  const countedAt: Array<number> = [];
  /** How many times it was asked at the head. */
  const atHead = { count: 0 };
  const answer = (
    method: string,
    params: ReadonlyArray<unknown>,
  ): Effect.Effect<unknown, Transport.Error> => {
    asked.push(method);
    const [first, second] = params;
    switch (method) {
      case "eth_getTransactionReceipt":
        return Effect.andThen(
          state.gate,
          Effect.sync(() => state.receipts.get(String(first)) ?? null),
        ).pipe(Effect.tap(() => state.answered));
      case "eth_getTransactionBySenderAndNonce":
        return state.named === undefined
          ? Effect.fail(RpcError.fromWire({ code: -32601, message: "the method does not exist" }))
          : Effect.succeed(state.named(first, second));
      case "eth_getTransactionByHash":
        return Effect.succeed(state.transactions.get(String(first)) ?? null);
      case "eth_getTransactionCount": {
        if (second === "latest" || second === "pending") {
          atHead.count += 1;
          return Effect.succeed(hex(state.count));
        }
        if (second === "finalized") {
          if (state.countAtFinal !== undefined) return state.countAtFinal;
          return state.final === undefined
            ? Effect.fail(RpcError.fromWire({ code: -39001, message: "finalized block not found" }))
            : Effect.succeed(hex(state.final() >= state.passedAt ? state.count : 5));
        }
        const at = Number(second);
        countedAt.push(at);
        if (state.refusal !== undefined) return Effect.fail(state.refusal);
        return Effect.succeed(hex(at >= state.passedAt ? state.count : 5));
      }
      case "eth_call":
        return Effect.succeed("0x");
      case "eth_getBlockReceipts":
        return state.blockReceiptsRefusal === undefined
          ? Effect.succeed(state.blockReceipts(first))
          : Effect.fail(state.blockReceiptsRefusal);
      case "eth_blockNumber":
        return Effect.map(state.late, () => chain.answer(method, params));
      case "eth_getBlockByNumber": {
        if (first === "latest") {
          return Effect.map(state.late, () => chain.answer(method, params));
        }
        if (state.tags.has(String(first))) {
          const tagged = state.tags.get(String(first));
          return tagged instanceof RpcError.RpcError ? Effect.fail(tagged) : Effect.succeed(tagged);
        }
        if (first === "finalized" && state.final !== undefined) {
          return Effect.succeed(chain.wireAt(state.final()));
        }
        const block = chain.answer(method, params) as object | null;
        const transactions = state.blocks.get(Number(first)) ?? [];
        return Effect.succeed(
          block !== null && second === true ? { ...block, transactions } : block,
        );
      }
      default:
        return Effect.sync(() => chain.answer(method, params));
    }
  };
  const count = (method: string) => asked.filter((one) => one === method).length;
  const layer = Layer.merge(
    Layer.succeed(Transport.Transport)(
      Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() => answer(method, params as ReadonlyArray<unknown>)),
      }),
    ),
    Layer.succeed(Block.Interval)("1 second"),
  );
  return { chain, state, asked, countedAt, atHead, count, provide: Effect.provide(layer) };
};

type Node = ReturnType<typeof scriptedNode>;

/** Lets the other fibers run until `condition` holds. Everything here is in memory. */
const until = (condition: () => boolean) =>
  Effect.repeat(Effect.yieldNow, { until: () => condition(), times: 20_000 }).pipe(
    Effect.andThen(Effect.sync(() => assert.isTrue(condition(), "it never came"))),
  );

/** A block is mined, and the wait is given the second it takes to see it. */
const nextHead = (node: Node, looked: () => boolean) =>
  Effect.gen(function* () {
    node.chain.mine();
    yield* TestClock.adjust("1 second");
    yield* until(looked);
  });

/** The same ten seconds later: a nonce that was taken all that time was taken by another. */
const tenSecondsLater = (node: Node, looked: () => boolean) =>
  Effect.andThen(TestClock.adjust("9 seconds"), nextHead(node, looked));

/** Heads ten seconds apart, until the wait is over. */
const untilOver = (node: Node, waiting: Fiber.Fiber<unknown, unknown>) =>
  Effect.gen(function* () {
    for (let head = 0; head < 30 && waiting.pollUnsafe() === undefined; head++) {
      yield* TestClock.adjust("9 seconds");
      node.chain.mine();
      yield* TestClock.adjust("1 second");
      yield* settle;
    }
    assert.isDefined(waiting.pollUnsafe(), "the wait is over");
  });

/** Lets what is running go as far as it can: nothing more is asked before the clock moves. */
const settle = Effect.repeat(Effect.yieldNow, { times: 25 });

describe("Tx.wait: what is asked before any head", { concurrent: true }, () => {
  const B = hashOf(0xbb);
  const C = hashOf(0xcc);
  const three = (nonces?: ReadonlyArray<number>): Tx.Transactions => ({
    _tag: "Transactions",
    hashes: [A, B, C],
    ...(nonces !== undefined && { nonces }),
    from: alice,
    chainId: 1,
  });

  // A receipt may come while its block is being built, on some chains: the block at its number is asked
  // for too, once, and says that the chain has it.
  it.effect("in a block: its receipt and that block are the requests, and no head is read", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
      const got = yield* Tx.wait(A).pipe(node.provide);
      assert.strictEqual(got.transactionHash, A);
      assert.deepStrictEqual(node.asked, ["eth_getTransactionReceipt", "eth_getBlockByNumber"]);
    }),
  );

  it.effect("confirmations: 3, and it is that deep: a request more, for where the chain is", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      // the chain has three blocks, and it is in the first
      node.state.receipts.set(A, receipt(A, node.chain.wireAt(0)));
      const got = yield* Tx.wait(A, { confirmations: 3 }).pipe(node.provide);
      assert.strictEqual(got.transactionHash, A);
      assert.deepStrictEqual(node.asked, [
        "eth_getTransactionReceipt",
        "eth_blockNumber",
        "eth_getBlockByNumber",
      ]);
    }),
  );

  it.effect("Tx.confirmations piped: the same as the key, and the key wins over it", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.receipts.set(A, receipt(A, node.chain.wireAt(0)));
      // piped, three deep: a request more, for where the chain is
      yield* Tx.wait(A).pipe(Tx.confirmations(3), node.provide);
      assert.deepStrictEqual(node.asked, [
        "eth_getTransactionReceipt",
        "eth_blockNumber",
        "eth_getBlockByNumber",
      ]);
      // the key says one: the receipt is enough, with its block
      node.asked.length = 0;
      yield* Tx.wait(A, { confirmations: 1 }).pipe(Tx.confirmations(3), node.provide);
      assert.deepStrictEqual(node.asked, ["eth_getTransactionReceipt", "eth_getBlockByNumber"]);
    }),
  );

  for (const tag of ["safe", "finalized"] as const) {
    it.effect(`confirmations: "${tag}", and that block reached it: a request more, for it`, () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        const mined = node.chain.wireAt(1);
        node.state.receipts.set(A, receipt(A, mined));
        node.state.tags.set(tag, mined);
        const got = yield* Tx.wait(A, { confirmations: tag }).pipe(node.provide);
        assert.strictEqual(got.blockHash, mined.hash);
        // the block of the tag, and the one of the receipt
        assert.deepStrictEqual(node.asked, [
          "eth_getTransactionReceipt",
          "eth_getBlockByNumber",
          "eth_getBlockByNumber",
        ]);
      }),
    );
  }

  it.effect("in a block, not deep enough: the heads say when, then it is asked for once more", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const mined = node.chain.wireAt();
      node.state.receipts.set(A, receipt(A, mined));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A, { confirmations: 3 }));
        yield* until(() => node.count("eth_getBlockByNumber") === 2);
        yield* settle;
        // At the first head, what was read a moment ago stands: nothing is asked again.
        assert.deepStrictEqual(node.asked, [
          "eth_getTransactionReceipt",
          "eth_blockNumber",
          "eth_getBlockByNumber",
          "eth_getBlockByNumber",
        ]);
        yield* nextHead(node, () => node.count("eth_getBlockByNumber") === 3);
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(waiting)).blockHash, mined.hash);
        // two heads, and the receipt once more at the one that makes it deep enough
        assert.deepStrictEqual(node.asked.slice(4), [
          "eth_getBlockByNumber",
          "eth_getBlockByNumber",
          "eth_getTransactionReceipt",
        ]);
      }).pipe(node.provide);
    }),
  );

  it.effect("in no block: the first head does not ask for its receipt again", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, transaction(A, 5));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => node.atHead.count === 1);
        yield* settle;
        assert.deepStrictEqual(node.asked, [
          "eth_getTransactionReceipt",
          "eth_getBlockByNumber",
          "eth_getTransactionByHash",
          "eth_getTransactionCount",
        ]);
        node.chain.mine();
        node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(waiting)).transactionHash, A);
        assert.deepStrictEqual(node.asked.slice(4), [
          "eth_getBlockByNumber",
          "eth_getTransactionReceipt",
        ]);
      }).pipe(node.provide);
    }),
  );

  /** The transaction is mined right after the node said it has no receipt for it. */
  const minedRightAfter = (node: Node, count?: number) => {
    node.state.answered = Effect.sync(() => {
      node.state.answered = Effect.void;
      node.chain.mine();
      const block = node.chain.wireAt();
      node.state.receipts.set(A, receipt(A, block));
      node.state.transactions.set(A, transaction(A, 5, block));
      if (count !== undefined) node.state.count = count;
    });
  };

  it.effect(
    "mined before the first head: the node says it is in a block, and it is asked for",
    () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        node.state.transactions.set(A, transaction(A, 5));
        minedRightAfter(node);
        // no second head comes: the clock of the test does not move
        const got = yield* Tx.wait(A).pipe(node.provide);
        assert.strictEqual(got.blockHash, node.chain.wireAt().hash);
        assert.deepStrictEqual(node.asked, [
          "eth_getTransactionReceipt",
          "eth_getBlockByNumber",
          "eth_getTransactionByHash",
          "eth_getTransactionReceipt",
        ]);
      }),
  );

  it.effect("the same with its nonce said: the count of its sender says it moved", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      minedRightAfter(node, 6);
      const pending: Tx.Transactions = { ...three([5]), hashes: [A] };
      const [got] = yield* Tx.wait(pending).pipe(node.provide);
      assert.strictEqual(got?.blockHash, node.chain.wireAt().hash);
      assert.deepStrictEqual(node.asked, [
        "eth_chainId",
        "eth_getTransactionReceipt",
        "eth_getBlockByNumber",
        "eth_getTransactionCount",
        "eth_getTransactionReceipt",
      ]);
    }),
  );

  it.effect("several, all in blocks: their receipts together, and no head", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      for (const hash of [A, B, C])
        node.state.receipts.set(hash, receipt(hash, node.chain.wireAt()));
      const receipts = yield* Tx.wait(three()).pipe(node.provide);
      assert.deepStrictEqual(
        receipts.map((one) => one.transactionHash),
        [A, B, C],
      );
      // the chain of the transport, which what was submitted is checked against, then the three, and
      // their block, which is the same one: once
      assert.deepStrictEqual(node.asked, [
        "eth_chainId",
        "eth_getTransactionReceipt",
        "eth_getTransactionReceipt",
        "eth_getTransactionReceipt",
        "eth_getBlockByNumber",
      ]);
    }),
  );

  it.effect("several, one in no block: the heads are for that one alone", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      for (const hash of [A, B]) node.state.receipts.set(hash, receipt(hash, node.chain.wireAt()));
      node.state.transactions.set(C, transaction(C, 5));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(three()));
        yield* until(() => node.atHead.count === 1);
        yield* settle;
        // the block of the two, then the head, for the third
        assert.deepStrictEqual(node.asked.slice(4), [
          "eth_getBlockByNumber",
          "eth_getBlockByNumber",
          "eth_getTransactionByHash",
          "eth_getTransactionCount",
        ]);
        node.chain.mine();
        node.state.receipts.set(C, receipt(C, node.chain.wireAt()));
        yield* TestClock.adjust("1 second");
        const receipts = yield* Fiber.join(waiting);
        assert.deepStrictEqual(
          receipts.map((one) => one.transactionHash),
          [A, B, C],
        );
        // the two that were in a block are not asked for again: one receipt, of the third
        assert.deepStrictEqual(node.asked.slice(8), [
          "eth_getBlockByNumber",
          "eth_getTransactionReceipt",
        ]);
      }).pipe(node.provide);
    }),
  );
});

describe("Tx.wait: a reorg while the node says how far it is", { concurrent: true }, () => {
  const B = hashOf(0xbb);

  /** Once, before the next answer: the last block is replaced, and three come on top. */
  const replacedMeanwhile = (node: Node) => {
    node.state.late = Effect.sync(() => {
      node.state.late = Effect.void;
      node.chain.reorg(1, 4);
      node.state.receipts.delete(A);
    });
  };

  /** The transaction is mined again, on the chain there is now. */
  const minedAgain = (node: Node) => {
    node.chain.mine();
    const block = node.chain.wireAt();
    node.state.receipts.set(A, receipt(A, block));
    return block.hash;
  };

  it.effect("the blocks of the new chain are not counted on the block that is gone", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
      node.state.transactions.set(A, transaction(A, 5));
      replacedMeanwhile(node);
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A, { confirmations: 3 }));
        yield* until(() => node.count("eth_blockNumber") === 1);
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        const again = minedAgain(node);
        yield* untilOver(node, waiting);
        assert.strictEqual((yield* Fiber.join(waiting)).blockHash, again);
      }).pipe(node.provide);
    }),
  );

  it.effect("nor on that of one transaction of several, at the first head", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
      for (const [hash, nonce] of [
        [A, 5],
        [B, 6],
      ] as const) {
        node.state.transactions.set(hash, transaction(hash, nonce));
      }
      replacedMeanwhile(node);
      yield* Effect.gen(function* () {
        const pending: Tx.Transactions = {
          _tag: "Transactions",
          hashes: [A, B],
          from: alice,
          chainId: 1,
        };
        const waiting = yield* Effect.forkChild(Tx.wait(pending, { confirmations: 2 }));
        yield* until(() => node.atHead.count > 0);
        yield* settle;
        const again = minedAgain(node);
        node.state.receipts.set(B, receipt(B, node.chain.wireAt()));
        yield* untilOver(node, waiting);
        const receipts = yield* Fiber.join(waiting);
        assert.deepStrictEqual(
          receipts.map(({ blockHash }) => blockHash),
          [again, again],
        );
      }).pipe(node.provide);
    }),
  );

  it.effect("nor on that of a batch whose signer has just read its receipt with its block", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
      replacedMeanwhile(node);
      const signer = scripted({
        status: () =>
          Effect.map(receiptOf(A).pipe(node.provide, Effect.orDie), (receipt): Tx.Handle.Status =>
            receipt === undefined
              ? { _tag: "Pending" }
              : { _tag: "Included", hashes: [A], receipts: [receipt] },
          ),
      });
      const handle: Tx.Handle = {
        _tag: "Handle",
        kind: "test",
        id: "0x01",
        from: alice,
        chainId: 1,
      };
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(handle, { confirmations: 3 }));
        yield* until(() => node.count("eth_blockNumber") === 1);
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        const again = minedAgain(node);
        yield* untilOver(node, waiting);
        assert.strictEqual((yield* Fiber.join(waiting))[0]!.blockHash, again);
      }).pipe(node.provide, signer.provide);
    }),
  );
});

describe("Tx.wait: a receipt of a block that is being built", { concurrent: true }, () => {
  /** The block after the head, as a node shows it while it is being built: its hash is of no block. */
  const early = (node: Node, hash = hashOf(0xe1)) => ({
    ...node.chain.wireAt(),
    number: hex(Number(node.chain.at().number) + 1),
    hash,
  });

  it.effect("there at the first look: the wait is for the block, and gives the receipt of it", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.receipts.set(A, receipt(A, early(node)));
      node.state.transactions.set(A, transaction(A, 5, early(node)));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => node.count("eth_getBlockByNumber") >= 2);
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        node.chain.mine();
        node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(waiting)).blockHash, node.chain.wireAt().hash);
      }).pipe(node.provide);
    }),
  );

  it.effect("the block comes between the two requests: the receipt is read again", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.receipts.set(A, receipt(A, early(node)));
      node.state.answered = Effect.sync(() => {
        node.state.answered = Effect.void;
        node.chain.mine();
        node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
      });
      const got = yield* Tx.wait(A).pipe(node.provide);
      assert.strictEqual(got.blockHash, node.chain.wireAt().hash);
    }),
  );

  it.effect.each([1, 2] as const)(
    "there at a head, for %s confirmations: none of its hashes is given",
    (confirmations) =>
      Effect.gen(function* () {
        const node = scriptedNode();
        node.state.transactions.set(A, transaction(A, 5));
        yield* Effect.gen(function* () {
          const waiting = yield* Effect.forkChild(Tx.wait(A, { confirmations }));
          yield* until(() => node.atHead.count === 1);
          // each look finds it in the next block, whose hash changes as it grows
          for (const fork of [0xe1, 0xe2]) {
            node.chain.mine();
            node.state.receipts.set(A, receipt(A, early(node, hashOf(fork))));
            yield* TestClock.adjust("1 second");
            yield* settle;
            assert.isUndefined(waiting.pollUnsafe());
          }
          node.chain.mine();
          const block = node.chain.wireAt();
          node.state.receipts.set(A, receipt(A, block));
          for (let deep = 0; deep < confirmations; deep++) {
            yield* TestClock.adjust("1 second");
            yield* settle;
            if (deep + 1 < confirmations) node.chain.mine();
          }
          const got = yield* Fiber.join(waiting);
          assert.deepStrictEqual(
            [got.blockHash, got.blockNumber],
            [block.hash, BigInt(block.number)],
          );
          // a transaction whose receipt comes early is not looked for: it is there
          assert.strictEqual(node.count("eth_getTransactionByHash"), 1);
        }).pipe(node.provide);
      }),
  );

  it.effect(
    "of a block that came since the head: that block is asked for, and not the next head",
    () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        node.state.transactions.set(A, transaction(A, 5));
        yield* Effect.gen(function* () {
          const waiting = yield* Effect.forkChild(Tx.wait(A));
          yield* until(() => node.atHead.count === 1);
          node.chain.mine();
          // the head was read, and the next block comes before the receipt is asked for
          node.state.gate = Effect.sync(() => {
            node.state.gate = Effect.void;
            node.chain.mine();
            node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
          });
          yield* TestClock.adjust("1 second");
          assert.strictEqual((yield* Fiber.join(waiting)).blockHash, node.chain.wireAt().hash);
        }).pipe(node.provide);
      }),
  );

  // The sequencer that was building the block fails. Another one makes the block again, without it.
  it.effect.each([
    ["at the first look", true],
    ["at a head", false],
  ] as const)(
    "seen %s, and another one of its nonce is in the real block: dropped, and never paid",
    ([, isFirst]) =>
      Effect.gen(function* () {
        const B = hashOf(0xbb);
        const node = scriptedNode();
        const sent = transaction(A, 5);
        node.state.transactions.set(A, sent);
        if (isFirst) node.state.receipts.set(A, receipt(A, early(node)));
        yield* Effect.gen(function* () {
          const waiting = yield* Effect.forkChild(Tx.wait(A));
          yield* until(() => node.count("eth_getBlockByNumber") >= 1);
          yield* settle;
          if (!isFirst) {
            node.chain.mine();
            node.state.receipts.set(A, receipt(A, early(node)));
            yield* TestClock.adjust("1 second");
            yield* settle;
          }
          assert.isUndefined(waiting.pollUnsafe());
          node.state.receipts.delete(A);
          node.chain.mine();
          const block = node.chain.wireAt();
          const other = { ...transaction(B, 5, block), value: "0x2" };
          node.state.count = 6;
          node.state.passedAt = Number(block.number);
          node.state.blocks.set(node.state.passedAt, [other]);
          node.state.transactions.set(B, other);
          node.state.receipts.set(B, receipt(B, block));
          yield* untilOver(node, waiting);
          const error = yield* Effect.flip(Fiber.join(waiting));
          assert.instanceOf(error, Tx.Dropped);
          assert.deepStrictEqual([error.transaction, error.replacedBy], [A, B]);
          assert.deepStrictEqual(error.receipts, []);
        }).pipe(node.provide);
      }),
  );

  it.effect("nothing takes its place, and the node has it again: it is waited for", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, transaction(A, 5));
      node.state.receipts.set(A, receipt(A, early(node)));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => node.count("eth_getBlockByNumber") >= 2);
        node.state.receipts.delete(A);
        for (const _ of [1, 2, 3]) {
          node.chain.mine();
          yield* TestClock.adjust("1 second");
          yield* settle;
        }
        assert.isUndefined(waiting.pollUnsafe());
        node.chain.mine();
        node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(waiting)).blockHash, node.chain.wireAt().hash);
      }).pipe(node.provide);
    }),
  );

  it.effect("a time limit does not say that it is in a block", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, transaction(A, 5));
      node.state.receipts.set(A, receipt(A, early(node)));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A, { timeout: "5 seconds" }));
        yield* until(() => node.count("eth_getBlockByNumber") >= 2);
        yield* settle;
        yield* TestClock.adjust("5 seconds");
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Lost);
        assert.deepStrictEqual([error.reason._tag, error.receipts], ["TimedOut", []]);
      }).pipe(node.provide);
    }),
  );

  it.effect("Tx.receipt: none, until the chain has the block", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.receipts.set(A, receipt(A, early(node)));
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Tx.receipt(A), Option.none());
        // read before the block was made, and once more after
        node.state.answered = Effect.sync(() => {
          node.state.answered = Effect.void;
          node.chain.mine();
          node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
        });
        const found = Option.getOrThrow(yield* Tx.receipt(A));
        assert.strictEqual(found.blockHash, node.chain.wireAt().hash);
        // the block was made again without it, and the node has not forgotten its receipt
        node.chain.reorg(1);
        assert.deepStrictEqual(yield* Tx.receipt(A), Option.none());
      }).pipe(node.provide);
    }),
  );

  it.effect("only the place of the block is read: a client may write the rest its own way", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const block = node.chain.wireAt();
      const odd = { ...block, extraData: null, size: "large", transactions: ["none"] };
      node.state.tags.set("latest", odd).set(block.number, odd);
      node.state.receipts.set(A, receipt(A, block));
      yield* Effect.gen(function* () {
        const waited = yield* Tx.wait(A);
        assert.strictEqual(waited.blockHash, block.hash);
        assert.deepStrictEqual(Option.getOrThrow(yield* Tx.receipt(A)), waited);
        const head = Option.getOrThrow(yield* Stream.runHead(Block.watch));
        assert.deepStrictEqual(head, node.chain.at());
      }).pipe(node.provide);
    }),
  );
});

describe("Tx.wait: a nonce that is taken, and no receipt", { concurrent: true }, () => {
  it.effect("at one head is a node that has the block before the receipt: it is not dropped", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, transaction(A, 5));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => node.atHead.count === 1);
        // It is mined: the count moved, and the node does not have the receipt yet.
        node.state.count = 6;
        yield* nextHead(node, () => node.count("eth_getTransactionCount") === 2);
        assert.isUndefined(waiting.pollUnsafe());
        node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        const got = yield* Fiber.join(waiting);
        assert.strictEqual(got.transactionHash, A);
        // Nothing was looked for in the blocks: one head is not two. The three heads were read, and
        // the block of the receipt, which is under the last one.
        assert.strictEqual(
          node.asked.filter((method) => method === "eth_getBlockByNumber").length,
          4,
        );
      }).pipe(node.provide);
    }),
  );

  it.effect("at two heads, taken by itself: it is in a block, and is asked for again", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, transaction(A, 5));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => node.atHead.count === 1);
        node.state.count = 6;
        node.chain.mine();
        const mined = node.chain.wireAt();
        node.state.passedAt = Number(mined.number);
        node.state.blocks.set(node.state.passedAt, [transaction(A, 5, mined)]);
        yield* TestClock.adjust("1 second");
        yield* until(() => node.count("eth_getTransactionCount") === 2);
        yield* tenSecondsLater(node, () => node.asked.at(-1) === "eth_getBlockByNumber");
        // what took the nonce was looked for, and is the transaction itself
        assert.isUndefined(waiting.pollUnsafe());
        node.state.receipts.set(A, receipt(A, mined));
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(waiting)).blockHash, mined.hash);
      }).pipe(node.provide);
    }),
  );

  it.effect("at two heads, by what no block shows: lost, and not dropped", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, transaction(A, 5));
      node.state.count = 6;
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => node.atHead.count === 1);
        yield* tenSecondsLater(node, () => waiting.pollUnsafe() !== undefined);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Lost);
        assert.isFalse(Tx.isOutcome(error));
        assert.deepStrictEqual(
          [error.reason, error.transaction, error.cause],
          [{ _tag: "NonceTaken" }, A, undefined],
        );
      }).pipe(node.provide);
    }),
  );
});

// Such a type may hold a list of calls, and count its nonces its own way.
describe("Tx.wait: a transaction of a type with no name", { concurrent: true }, () => {
  const B = hashOf(0xbb);
  const looks = (node: Node) => node.count("eth_getTransactionByHash");

  /** One that leaves out the fields named, as its chain does. */
  const strange = (
    hash: Hash.Hash,
    leftOut: ReadonlyArray<string>,
    block?: MockChain.WireBlock,
    fields?: object,
  ) => ({
    ...Object.fromEntries(
      Object.entries(transaction(hash, 5, block)).filter(([key]) => !leftOut.includes(key)),
    ),
    type: "0x76",
    ...fields,
  });
  const calls = ["to", "value", "input", "r", "s"];

  it.effect.each([
    ["it does not say its nonce", strange(A, ["nonce", "to"])],
    ["it says what it carries, and not its nonce", strange(A, ["nonce"])],
    ["it does not say what it carries", strange(A, calls)],
    ["it is written as a contract made from no code", strange(A, [], undefined, { to: null })],
  ] as const)("%s: only its receipt settles it, whatever the count of its sender", ([, sent]) =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, sent);
      node.state.count = 6;
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => looks(node) === 1);
        for (const look of [2, 3, 4]) yield* nextHead(node, () => looks(node) === look);
        assert.isUndefined(waiting.pollUnsafe());
        // its nonce is not the one the node counts: it is not asked for
        assert.strictEqual(node.count("eth_getTransactionCount"), 0);
        node.chain.mine();
        node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(waiting)).transactionHash, A);
      }).pipe(node.provide);
    }),
  );

  it.effect("mined before the first head: its receipt is asked for at once", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.answered = Effect.sync(() => {
        node.state.answered = Effect.void;
        node.chain.mine();
        const block = node.chain.wireAt();
        node.state.receipts.set(A, receipt(A, block));
        node.state.transactions.set(A, strange(A, calls, block));
      });
      // no second head comes: the clock of the test does not move
      const got = yield* Tx.wait(A).pipe(node.provide);
      assert.strictEqual(got.blockHash, node.chain.wireAt().hash);
    }),
  );

  it.effect("forgotten by the node: lost three heads and two minutes after it last had it", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, strange(A, calls));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => looks(node) === 1);
        // no head for that long: it is looked at all the same
        yield* TestClock.adjust("5 minutes");
        yield* settle;
        node.state.transactions.delete(A);
        const before = looks(node);
        for (const look of [1, 2, 3, 4]) yield* nextHead(node, () => looks(node) === before + look);
        // more than three heads without it, and five minutes into the wait
        assert.isUndefined(waiting.pollUnsafe());
        yield* TestClock.adjust("2 minutes");
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Lost);
        assert.deepStrictEqual([error.reason._tag, error.transaction], ["UnknownTransaction", A]);
      }).pipe(node.provide);
    }),
  );

  it.effect("known again, and forgotten again: the two minutes start over", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const sent = strange(A, calls);
      node.state.transactions.set(A, sent);
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => looks(node) === 1);
        node.state.transactions.delete(A);
        for (const look of [2, 3]) yield* nextHead(node, () => looks(node) === look);
        node.state.transactions.set(A, sent);
        yield* nextHead(node, () => looks(node) === 4);
        node.state.transactions.delete(A);
        yield* nextHead(node, () => looks(node) === 5);
        yield* TestClock.adjust("118 seconds");
        yield* nextHead(node, () => looks(node) > 5);
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        yield* nextHead(node, () => waiting.pollUnsafe() !== undefined);
        assert.instanceOf(yield* Effect.flip(Fiber.join(waiting)), Tx.Lost);
      }).pipe(node.provide);
    }),
  );

  it.effect("nine in a block and no receipt yet: each is asked for by its hash at the next", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const nine = Array.from({ length: 9 }, (_, index) => hashOf(0x10 + index));
      const held = node.chain.wireAt();
      for (const hash of nine) node.state.transactions.set(hash, strange(hash, calls, held));
      // the next block holds none of them
      node.state.blockReceipts = () => [];
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(
          Tx.wait({ _tag: "Transactions", hashes: nine, from: alice, chainId: 1 }),
        );
        yield* until(() => looks(node) === 18);
        yield* settle;
        for (const hash of nine) node.state.receipts.set(hash, receipt(hash, held));
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        assert.lengthOf(yield* Fiber.join(waiting), 9);
        assert.strictEqual(node.count("eth_getBlockReceipts"), 0);
      }).pipe(node.provide);
    }),
  );

  /** Waited for with the nonce its signer said, which another transaction of alice has too. */
  const said = { _tag: "Transactions", hashes: [A], nonces: [5], from: alice, chainId: 1 } as const;

  it.effect("whose signer said a nonce, taken by its number: it is not dropped", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, strange(A, calls));
      node.state.count = 6;
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(said));
        yield* until(() => node.count("eth_getTransactionCount") >= 1);
        for (const look of [1, 2, 3]) yield* tenSecondsLater(node, () => looks(node) === look);
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        node.chain.mine();
        node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(waiting))[0]!.transactionHash, A);
      }).pipe(node.provide);
    }),
  );

  it.effect.each([
    ["the node has it by its hash", true],
    ["the node has it in the block alone", false],
  ] as const)("in one block with another of that number, its receipt late: %s", ([, byHash]) =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.count = 6;
      const block = node.chain.wireAt();
      node.state.passedAt = Number(block.number);
      node.state.blocks.set(Number(block.number), [
        strange(B, calls, block),
        strange(A, calls, block),
      ]);
      if (byHash) node.state.transactions.set(A, strange(A, calls, block));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(said));
        yield* until(() => node.count("eth_getTransactionCount") >= 1);
        yield* tenSecondsLater(node, () => looks(node) === 1);
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        node.state.receipts.set(A, receipt(A, block));
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(waiting))[0]!.blockHash, block.hash);
      }).pipe(node.provide);
    }),
  );

  it.effect("that reverted and does not say what it carries is not run again: unanswered", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const block = node.chain.wireAt();
      const reason = Effect.gen(function* () {
        node.asked.length = 0;
        const error = yield* Effect.flip(Tx.wait(A));
        assert.instanceOf(error, Tx.Reverted);
        return error.reason;
      }).pipe(node.provide);
      node.state.receipts.set(A, { ...receipt(A, block), status: "0x0" });
      node.state.transactions.set(A, strange(A, calls, block));
      const unexplained = yield* reason;
      assert.instanceOf(unexplained, Tx.Unexplained);
      assert.strictEqual(unexplained.replay, "unanswered");
      assert.deepStrictEqual(node.asked, [
        "eth_getTransactionReceipt",
        "eth_getBlockByNumber",
        "eth_getTransactionByHash",
        "eth_getBlockByHash",
      ]);
      // one that leaves out its gas alone says enough to be run again
      node.state.transactions.set(A, strange(A, ["gas"], block));
      yield* reason;
      assert.strictEqual(node.asked.at(-1), "eth_call");
    }),
  );

  /** A transaction of a known type whose nonce is taken, and what the block that took it holds. */
  const taken = (
    inBlock: (block: MockChain.WireBlock) => ReadonlyArray<unknown>,
    first: object = transaction(A, 5),
  ) =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, first);
      return yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => node.atHead.count === 1);
        node.state.count = 6;
        node.chain.mine();
        const block = node.chain.wireAt();
        node.state.passedAt = Number(block.number);
        node.state.blocks.set(node.state.passedAt, inBlock(block));
        for (const hash of [B, hashOf(0xcc)]) node.state.receipts.set(hash, receipt(hash, block));
        yield* TestClock.adjust("1 second");
        yield* until(() => node.count("eth_getTransactionCount") === 2);
        yield* tenSecondsLater(node, () => waiting.pollUnsafe() !== undefined);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert(error._tag === "TxDropped" || error._tag === "TxLost");
        return error._tag === "TxDropped"
          ? [error._tag, error.reason, error.replacedBy]
          : [error._tag, error.reason];
      }).pipe(node.provide);
    });

  it.effect("one that took the nonce of another does not say whether it is the same call", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* taken((block) => [strange(B, calls, block)]), [
        "TxLost",
        { _tag: "NonceTaken", replacedBy: B },
      ]);
    }),
  );

  // Its calls are in fields of its own, and those that are known say nothing: zeros, on some chains.
  const zeros = { to: `0x${"00".repeat(20)}`, value: "0x0" };
  it.effect.each([
    ["the second", transaction(A, 5), zeros],
    ["the first", strange(A, [], undefined, zeros), undefined],
    ["both, with the same fields,", strange(A, [], undefined, zeros), zeros],
  ] as const)("%s of such a type: nothing says that it is another call", ([, first, second]) =>
    Effect.gen(function* () {
      const inBlock = (block: MockChain.WireBlock) => [
        second === undefined ? transaction(B, 5, block) : strange(B, [], block, second),
      ];
      assert.deepStrictEqual(yield* taken(inBlock, first), [
        "TxLost",
        { _tag: "NonceTaken", replacedBy: B },
      ]);
    }),
  );

  it.effect("one with a nonce of its own that has the same number is not taken for it", () =>
    Effect.gen(function* () {
      const C = hashOf(0xcc);
      assert.deepStrictEqual(
        yield* taken((block) => [
          strange(B, calls, block),
          { ...transaction(C, 5, block), value: "0x2" },
        ]),
        ["TxDropped", { _tag: "Replaced" }, C],
      );
      // two that cannot be told apart: neither is named
      assert.deepStrictEqual(
        yield* taken((block) => [strange(B, calls, block), strange(C, calls, block)]),
        ["TxLost", { _tag: "NonceTaken" }],
      );
    }),
  );
});

describe("Tx.wait: a hash the node has never heard of", { concurrent: true }, () => {
  /** How many heads the wait looked at: the node is asked for the transaction at each. */
  const looks = (node: Node) => node.count("eth_getTransactionByHash");

  it.effect("is not lost at three heads: a wallet's own node may be alone to have it", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => looks(node) === 1);
        yield* nextHead(node, () => looks(node) === 2);
        yield* nextHead(node, () => looks(node) === 3);
        yield* nextHead(node, () => looks(node) === 4);
        // four heads in a row, a few seconds into the wait
        assert.isUndefined(waiting.pollUnsafe());
        // It reaches the node, and is mined: the wait was right not to give up.
        node.state.transactions.set(A, transaction(A, 5));
        node.chain.mine();
        node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(waiting)).transactionHash, A);
      }).pipe(node.provide);
    }),
  );

  it.effect("is lost at the first head it is still unknown at, two minutes into the wait", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => looks(node) === 1);
        yield* nextHead(node, () => looks(node) === 2);
        yield* nextHead(node, () => looks(node) === 3);
        // one second short of two minutes: the head that comes then changes nothing
        yield* TestClock.adjust("116 seconds");
        yield* settle;
        const before = looks(node);
        yield* nextHead(node, () => looks(node) === before + 1);
        assert.isUndefined(waiting.pollUnsafe());
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Lost);
        assert.isFalse(Tx.isOutcome(error));
        assert.deepStrictEqual([error.reason._tag, error.transaction], ["UnknownTransaction", A]);
      }).pipe(node.provide);
    }),
  );

  for (const [to, skew] of ways) {
    it.effect(`a machine whose date is set ${to}: two minutes stay two minutes`, () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        const date = yield* dateSet;
        yield* Effect.gen(function* () {
          const waiting = yield* Effect.forkChild(Tx.wait(A));
          yield* until(() => looks(node) === 1);
          yield* nextHead(node, () => looks(node) === 2);
          yield* date.by(skew);
          yield* nextHead(node, () => looks(node) === 3);
          yield* nextHead(node, () => looks(node) === 4);
          yield* settle;
          assert.isUndefined(waiting.pollUnsafe(), "a few seconds into the wait");
          yield* TestClock.adjust("2 minutes");
          node.chain.mine();
          yield* TestClock.adjust("1 second");
          yield* settle;
          assert.isDefined(waiting.pollUnsafe(), "two minutes into the wait");
          assert.instanceOf(yield* Effect.flip(Fiber.join(waiting)), Tx.Lost);
        }).pipe(node.provide, date.provide);
      }),
    );
  }

  /** A wait on a transaction the node has, once its nonce was seen free. */
  const heardOf = (node: Node, pending: Tx.Transactions | Hash.Hash) =>
    Effect.gen(function* () {
      node.state.transactions.set(A, transaction(A, 5));
      const waiting = yield* Effect.forkChild(
        typeof pending === "string" ? Tx.wait(pending) : Tx.wait(pending),
      );
      yield* until(() => node.atHead.count === 1);
      yield* settle;
      return waiting;
    });

  it.effect("once heard of, is asked for again two minutes later: the node still has it", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      yield* Effect.gen(function* () {
        const waiting = yield* heardOf(node, A);
        yield* nextHead(node, () => node.count("eth_getTransactionCount") === 2);
        assert.strictEqual(looks(node), 1);
        yield* TestClock.adjust("119 seconds");
        yield* nextHead(node, () => looks(node) === 2);
        // two minutes again from there: the next heads do not ask
        for (const _ of [1, 2, 3]) {
          const before = node.count("eth_getTransactionCount");
          yield* nextHead(node, () => node.count("eth_getTransactionCount") > before);
        }
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        assert.strictEqual(looks(node), 2);
        yield* Fiber.interrupt(waiting);
      }).pipe(node.provide);
    }),
  );

  it.effect("heard of, then forgotten with its nonce free: lost, two minutes after that", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      yield* Effect.gen(function* () {
        const waiting = yield* heardOf(node, A);
        node.state.transactions.delete(A);
        yield* nextHead(node, () => node.count("eth_getTransactionCount") === 2);
        yield* TestClock.adjust("118 seconds");
        // it is asked for again after two minutes, and that is the first time it is not there
        yield* nextHead(node, () => looks(node) === 2);
        for (const look of [3, 4, 5]) yield* nextHead(node, () => looks(node) === look);
        yield* TestClock.adjust("115 seconds");
        yield* nextHead(node, () => looks(node) > 5);
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        yield* nextHead(node, () => waiting.pollUnsafe() !== undefined);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Lost);
        assert.deepStrictEqual([error.reason._tag, error.transaction], ["UnknownTransaction", A]);
      }).pipe(node.provide);
    }),
  );

  it.effect("no block after the one that took its nonce: it is looked at again all the same", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      yield* Effect.gen(function* () {
        const waiting = yield* heardOf(node, A);
        const B = hashOf(0xbb);
        node.chain.mine();
        const block = node.chain.wireAt();
        node.state.count = 6;
        node.state.passedAt = Number(block.number);
        node.state.blocks.set(node.state.passedAt, [transaction(B, 5, block)]);
        node.state.receipts.set(B, receipt(B, block));
        yield* TestClock.adjust("15 seconds");
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        yield* TestClock.adjust("1 second");
        const got = yield* Fiber.join(waiting);
        assert.strictEqual("transactionHash" in got && got.transactionHash, B);
      }).pipe(node.provide);
    }),
  );

  it.effect("whose signer said its nonce, and is not here: asked for at the second head", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      yield* Effect.gen(function* () {
        const waiting = yield* heardOf(node, {
          _tag: "Transactions",
          hashes: [A],
          nonces: [5],
          fields: [{ nonce: 5 }],
          from: alice,
          chainId: 1,
        });
        // one that is mined in the next block costs no request for its hash
        yield* settle;
        assert.strictEqual(looks(node), 0);
        node.state.transactions.delete(A);
        for (const look of [1, 2, 3]) yield* nextHead(node, () => looks(node) === look);
        yield* TestClock.adjust("115 seconds");
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        yield* untilOver(node, waiting);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Lost);
        // its signer is not here to say the nonce: the pending does
        assert.deepStrictEqual(error.reason, { _tag: "UnknownTransaction", nonce: 5 });
      }).pipe(node.provide);
    }),
  );
});

describe(
  "Tx.wait: a reorg that takes a transaction the node then does not have",
  { concurrent: true },
  () => {
    it.effect.each([
      ["not deep enough yet", 100],
      ["deep enough, beside one that is not", 1],
    ] as const)("%s: it is given two minutes from there, however long the wait was", ([, deep]) =>
      Effect.gen(function* () {
        const node = scriptedNode();
        const other = hashOf(0xbb);
        node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
        node.state.transactions.set(other, transaction(other, 5));
        const hashes = deep === 1 ? [A, other] : [A];
        const looks = () =>
          node.asked.filter((method) => method === "eth_getTransactionByHash").length;
        yield* Effect.gen(function* () {
          const waiting = yield* Effect.forkChild(
            Tx.wait(
              { _tag: "Transactions", hashes, from: alice, chainId: 1 },
              { confirmations: deep },
            ),
          );
          yield* until(() => node.count("eth_getBlockByNumber") === 1);
          yield* TestClock.adjust("3 minutes");
          yield* nextHead(node, () => node.count("eth_getBlockByNumber") > 100);
          yield* settle;
          const before = looks();
          node.state.receipts.delete(A);
          node.chain.reorg(2);
          yield* TestClock.adjust("1 second");
          yield* until(() => looks() === before + 1);
          for (const look of [2, 3, 4]) yield* nextHead(node, () => looks() === before + look);
          yield* settle;
          assert.isUndefined(waiting.pollUnsafe());
          yield* TestClock.adjust("2 minutes");
          // lost, and the wait goes on while the other is on its way
          yield* nextHead(node, () => looks() > before + 4);
          yield* settle;
          assert.strictEqual(waiting.pollUnsafe() === undefined, deep === 1);
          node.chain.mine();
          node.state.receipts.set(other, receipt(other, node.chain.wireAt()));
          yield* TestClock.adjust("1 second");
          const error = yield* Effect.flip(Fiber.join(waiting));
          assert.instanceOf(error, Tx.Lost);
          assert.strictEqual(error.transaction, A);
          assert.deepStrictEqual(
            error.receipts.map((one) => one.transactionHash),
            deep === 1 ? [other] : [],
          );
        }).pipe(node.provide);
      }),
    );
  },
);

describe("Tx.wait: when it looks", { concurrent: true }, () => {
  it.effect("a wait that is slower than the blocks looks at the latest head only", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, transaction(A, 5));
      const gate = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        // asked for first, then looked at once, at the head the chain is at
        yield* until(() => node.atHead.count === 1);
        assert.strictEqual(node.count("eth_getTransactionReceipt"), 1);
        // From here the node takes its time to answer: the look at the next head is held.
        node.state.gate = Deferred.await(gate);
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        yield* until(() => node.count("eth_getTransactionReceipt") === 2);
        // Five blocks while it does.
        for (let block = 0; block < 5; block++) {
          node.chain.mine();
          yield* TestClock.adjust("1 second");
        }
        yield* Deferred.succeed(gate, undefined);
        // The look that was late, then one at the head: not one per block that went by.
        yield* until(() => node.count("eth_getTransactionCount") === 3);
        yield* Effect.repeat(Effect.yieldNow, { times: 100 });
        assert.strictEqual(node.count("eth_getTransactionReceipt"), 3);
        assert.strictEqual(node.count("eth_getTransactionCount"), 3);
        node.chain.mine();
        node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(waiting)).blockHash, node.chain.wireAt().hash);
      }).pipe(node.provide);
    }),
  );

  it.effect("a receipt that is held is not asked for again, until the chain moves under it", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const mined = node.chain.wireAt();
      node.state.receipts.set(A, receipt(A, mined));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A, { confirmations: 4 }));
        yield* until(() => node.count("eth_getTransactionReceipt") === 1);
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        yield* until(() => node.count("eth_getBlockByNumber") >= 2);
        assert.strictEqual(node.count("eth_getTransactionReceipt"), 1);
        // The last block is replaced: what was read may not hold any more.
        node.chain.reorg(1);
        yield* TestClock.adjust("1 second");
        yield* until(() => node.count("eth_getTransactionReceipt") === 2);
        assert.isUndefined(waiting.pollUnsafe());
        // Deep enough: asked for once more, and still in its block.
        node.chain.mine(2);
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(waiting)).blockHash, mined.hash);
        assert.strictEqual(node.count("eth_getTransactionReceipt"), 3);
      }).pipe(node.provide);
    }),
  );

  it.effect("deep enough, and gone when asked once more: the wait goes on", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
      node.state.transactions.set(A, transaction(A, 5));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A, { confirmations: 2 }));
        yield* until(() => node.count("eth_getTransactionReceipt") === 1);
        node.state.receipts.delete(A);
        yield* nextHead(node, () => node.count("eth_getTransactionReceipt") === 2);
        assert.isUndefined(waiting.pollUnsafe());
        // it is mined again, two blocks later
        node.chain.mine();
        const again = node.chain.wireAt();
        node.state.receipts.set(A, receipt(A, again));
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(waiting)).blockHash, again.hash);
      }).pipe(node.provide);
    }),
  );

  it.effect("in another block when asked once more: that one is to be as deep", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A, { confirmations: 3 }));
        yield* until(() => node.count("eth_getTransactionReceipt") === 1);
        yield* nextHead(node, () => true);
        node.chain.mine();
        const again = node.chain.wireAt();
        node.state.receipts.set(A, receipt(A, again));
        yield* TestClock.adjust("1 second");
        for (const _ of [2, 3]) {
          yield* settle;
          assert.isUndefined(waiting.pollUnsafe());
          node.chain.mine();
          yield* TestClock.adjust("1 second");
        }
        assert.strictEqual((yield* Fiber.join(waiting)).blockHash, again.hash);
      }).pipe(node.provide);
    }),
  );

  it.effect("no transaction: no receipt, and nothing is asked, however deep", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const none: Tx.Transactions = { _tag: "Transactions", hashes: [], from: alice, chainId: 1 };
      yield* Effect.gen(function* () {
        for (const confirmations of [1, 3, "finalized"] as const) {
          assert.deepStrictEqual(yield* Tx.wait(none, { confirmations }), []);
        }
        const asked = ["eth_blockNumber", "eth_getBlockByNumber"].map((method) =>
          node.count(method),
        );
        assert.deepStrictEqual(asked, [0, 0]);
      }).pipe(node.provide);
    }),
  );

  it.effect.each([0, -3, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "%s confirmations are none: nothing is asked, signed or written",
    (confirmations) =>
      Effect.gen(function* () {
        const node = scriptedNode();
        node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
        const writes: Array<string> = [];
        const once = Tx.Once.make({
          claim: (key) => Effect.sync(() => void writes.push(key)),
          swap: () => Effect.succeed(true),
        });
        // a signer that is asked nothing: it has no answer
        const signer = scripted({});
        const call = { to: bob, value: 1n };
        const pending: Tx.Transactions = {
          _tag: "Transactions",
          hashes: [A],
          from: alice,
          chainId: 1,
        };
        const refused = yield* Effect.all([
          Effect.flip(Tx.wait(A, { confirmations })),
          Effect.flip(Tx.wait(pending, { confirmations })),
          Effect.flip(Tx.wait(pending).pipe(Tx.confirmations(confirmations))),
          Effect.flip(Tx.send(call, { confirmations })),
          Effect.flip(Tx.send(call).pipe(Tx.confirmations(confirmations))),
          Effect.flip(Tx.sendOnce(call, { key: "a", confirmations })),
        ]).pipe(node.provide, signer.provide, Effect.provide(once));
        for (const error of refused) {
          assert(error._tag === "TxUnsupported");
          assert.deepStrictEqual(error.reason, { _tag: "InvalidOption" });
          assert.include(error.message, String(confirmations));
        }
        assert.deepStrictEqual([node.asked, writes], [[], []]);
        assert.lengthOf(signer.asked.submits, 0);
      }),
  );

  it.effect('a node that has no "finalized" block yet: the wait goes on until it has', () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const mined = node.chain.wireAt();
      node.state.receipts.set(A, receipt(A, mined));
      node.state.tags.set("finalized", null);
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A, { confirmations: "finalized" }));
        yield* until(() => node.asked.length >= 3);
        yield* nextHead(node, () => node.asked.length >= 5);
        assert.isUndefined(waiting.pollUnsafe());
        node.state.tags.set("finalized", node.chain.wireAt(Number(mined.number)));
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(waiting)).blockHash, mined.hash);
      }).pipe(node.provide);
    }),
  );
});

describe("Tx.wait: the heads stop", { concurrent: true }, () => {
  it.effect("and its nonce is taken: the node is asked all the same, and it is lost", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(
          Tx.wait({
            _tag: "Transactions",
            hashes: [A],
            nonces: [5],
            contents: [contentOf({ to: bob, data: "0x", value: 1n })],
            from: alice,
            chainId: 1,
          }),
        );
        yield* until(() => node.atHead.count === 1);
        // the node goes on, and the one that gives the heads does not
        node.state.count = 6;
        node.state.passedAt = 100;
        for (let quiet = 0; quiet < 4 && waiting.pollUnsafe() === undefined; quiet++) {
          yield* TestClock.adjust("15 seconds");
          yield* settle;
        }
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Lost);
        assert.strictEqual(error.reason._tag, "NonceTaken");
      }).pipe(node.provide);
    }),
  );
});

describe("Tx.wait: the receipts of a block", { concurrent: true }, () => {
  /** Nine transactions of alice, at nonces in a row: one more than is asked for by hash. */
  const nine = Array.from({ length: 9 }, (_, index) => hashOf(0x10 + index));
  const pending: Tx.Transactions = {
    _tag: "Transactions",
    hashes: nine,
    nonces: nine.map((_, index) => 5 + index),
    from: alice,
    chainId: 1,
  };

  it.effect("from a node that does not have the block yet: each is asked for by its hash", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(pending));
        // asked for first, by their hashes, then looked at once at the head the chain is at
        yield* until(() => node.atHead.count === 1);
        assert.strictEqual(node.count("eth_getTransactionReceipt"), 9);
        node.chain.mine();
        for (const hash of nine) node.state.receipts.set(hash, receipt(hash, node.chain.wireAt()));
        yield* TestClock.adjust("1 second");
        const receipts = yield* Fiber.join(waiting);
        assert.deepStrictEqual(
          receipts.map((one) => one.transactionHash),
          nine,
        );
        assert.strictEqual(node.count("eth_getBlockReceipts"), 1);
        assert.strictEqual(node.count("eth_getTransactionReceipt"), 18);
        // the nonce of their sender was asked for once per head, for the nine
        assert.strictEqual(node.count("eth_getTransactionCount"), 1);
      }).pipe(node.provide);
    }),
  );

  it.effect("unknown to the node at the first head: asked for by their hashes at the next", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const { nonces: _nonces, ...unsaid } = pending;
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(unsaid));
        // Their receipts, then the first head: the node knows none of the nine.
        yield* until(() => node.count("eth_getTransactionByHash") === 9);
        assert.strictEqual(node.count("eth_getTransactionReceipt"), 9);
        // They are in the block of that head after all, where no receipt was asked for: the
        // receipts of the next block would not show them.
        const held = node.chain.wireAt();
        for (const hash of nine) node.state.receipts.set(hash, receipt(hash, held));
        node.state.blockReceipts = () => [];
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        const receipts = yield* Fiber.join(waiting);
        assert.deepStrictEqual(
          receipts.map((one) => one.blockHash),
          nine.map(() => held.hash),
        );
        assert.strictEqual(node.count("eth_getBlockReceipts"), 0);
      }).pipe(node.provide);
    }),
  );

  it.effect("say which of them are in it: the others are waited for", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(pending));
        yield* until(() => node.atHead.count === 1);
        assert.strictEqual(node.count("eth_getTransactionReceipt"), 9);
        // The first eight are in the next block, the ninth in the one after.
        node.chain.mine();
        const first = node.chain.wireAt();
        node.state.blockReceipts = () => nine.slice(0, 8).map((hash) => receipt(hash, first));
        yield* TestClock.adjust("1 second");
        yield* until(() => node.count("eth_getBlockReceipts") === 1);
        // of the ninth: whether its nonce is taken, and whether something waits at it
        yield* until(() => node.count("eth_getTransactionCount") === 3);
        assert.isUndefined(waiting.pollUnsafe());
        node.chain.mine();
        const second = node.chain.wireAt();
        node.state.blockReceipts = () => [receipt(nine[8]!, second)];
        yield* TestClock.adjust("1 second");
        const receipts = yield* Fiber.join(waiting);
        assert.deepStrictEqual(
          receipts.map((one) => one.blockHash),
          [...nine.slice(0, 8).map(() => first.hash), second.hash],
        );
        // no receipt was asked for by its hash after the first look
        assert.strictEqual(node.count("eth_getTransactionReceipt"), 9);
        assert.strictEqual(node.count("eth_getBlockReceipts"), 2);
      }).pipe(node.provide);
    }),
  );

  it.effect(
    "of a pending that names a thousand: 256 are asked for at once, and all are given",
    () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        const hashes = Array.from(
          { length: 1_000 },
          (_, index) => `0x${(index + 1).toString(16).padStart(64, "0")}` as Hash.Hash,
        );
        for (const hash of hashes)
          node.state.receipts.set(hash, receipt(hash, node.chain.wireAt()));
        let [asking, most] = [0, 0];
        node.state.gate = Effect.suspend(() => {
          most = Math.max(most, (asking += 1));
          return Effect.yieldNow;
        });
        node.state.answered = Effect.sync(() => void (asking -= 1));
        const receipts = yield* Tx.wait({ ...pending, hashes }).pipe(node.provide);
        assert.deepStrictEqual(
          receipts.map(({ transactionHash }) => transactionHash),
          hashes,
        );
        assert.strictEqual(most, 256);
        // they are in one block, which is asked for once
        assert.strictEqual(node.count("eth_getBlockByNumber"), 1);
      }),
  );

  it.effect("refused at one head, by a node that is asked too much: asked again at the next", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.blockReceiptsRefusal = RpcError.fromWire({
        code: -32005,
        message: "Too many requests",
      });
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(pending));
        yield* until(() => node.atHead.count === 1);
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        yield* until(() => node.count("eth_getTransactionReceipt") === 18);
        assert.strictEqual(node.count("eth_getBlockReceipts"), 1);
        node.state.blockReceiptsRefusal = undefined;
        yield* until(() => node.count("eth_getTransactionCount") >= 2);
        node.chain.mine();
        const held = node.chain.wireAt();
        node.state.blockReceipts = () => nine.map((hash) => receipt(hash, held));
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(waiting)).length, 9);
        // one request for the nine, and none by their hashes
        assert.strictEqual(node.count("eth_getBlockReceipts"), 2);
        assert.strictEqual(node.count("eth_getTransactionReceipt"), 18);
      }).pipe(node.provide);
    }),
  );
});

describe("Tx.wait: a nonce taken before the wait began", { concurrent: true }, () => {
  const B = hashOf(0xbb);

  /** What was kept when it was submitted, read back: the node no longer has the transaction. */
  const kept: Tx.Transactions = {
    _tag: "Transactions",
    hashes: [A],
    nonces: [5],
    contents: [contentOf({ to: bob, data: "0x", value: 1n })],
    from: alice,
    chainId: 1,
  };

  /** A chain of `length` blocks whose block `at` holds a transaction of alice at that nonce. */
  const takenAt = (at: number, length: number, taker: object = {}, blockTime?: number) => {
    const node = scriptedNode(blockTime);
    node.chain.mine(length - 3);
    node.state.count = 6;
    node.state.passedAt = at;
    const block = node.chain.wireAt(at);
    node.state.blocks.set(at, [{ ...transaction(B, 5, block), ...taker }]);
    node.state.receipts.set(B, receipt(B, block));
    return node;
  };

  /** How many times the count was asked at the head: that of a numbered block is a search. */
  const counted = (node: Node) => node.atHead.count;

  /** The wait, through the two heads at which the nonce is seen taken, when it needs them. */
  const ended = (node: Node, pending = kept) =>
    Effect.gen(function* () {
      const waiting = yield* Effect.forkChild(Tx.wait(pending));
      yield* until(() => counted(node) === 1);
      yield* tenSecondsLater(node, () => waiting.pollUnsafe() !== undefined);
      return yield* Fiber.join(waiting);
    }).pipe(node.provide);

  it.effect.each([
    ["the block before the head", 299],
    ["seven blocks behind", 293],
    ["a hundred blocks behind", 200],
    ["the second block of the chain", 1],
    ["the first block of the chain", 0],
  ] as const)("by the same call, in %s: its receipt is the answer", ([, at]) =>
    Effect.gen(function* () {
      const node = takenAt(at, 300);
      const [got] = yield* ended(node);
      assert.deepStrictEqual([got?.transactionHash, got?.blockNumber], [B, BigInt(at)]);
      // no more than this, for three hundred blocks: the block itself is read once
      assert.isAtMost(node.countedAt.length, 13);
      assert.isTrue(node.countedAt.every((block) => block >= 0));
    }),
  );

  it.effect("the node says what took it: nothing is searched, and no state is needed", () =>
    Effect.gen(function* () {
      const node = takenAt(200, 300);
      node.state.refusal = RpcError.fromWire({ code: -32000, message: "missing trie node" });
      node.state.named = (from, nonce) =>
        String(from).toLowerCase() === alice && nonce === "0x5"
          ? transaction(B, 5, node.chain.wireAt(200))
          : null;
      const [got] = yield* ended(node);
      assert.strictEqual(got?.transactionHash, B);
      assert.strictEqual(node.count("eth_getTransactionBySenderAndNonce"), 1);
      assert.deepStrictEqual(node.countedAt, []);
    }),
  );

  it.effect("and no node has the receipt of what took it: it is not said to be replaced", () =>
    Effect.gen(function* () {
      const node = takenAt(200, 300, { value: "0x2" });
      node.state.receipts.clear();
      const waiting = yield* Effect.forkChild(Tx.wait(kept).pipe(node.provide));
      yield* untilOver(node, waiting);
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, TransportError.TransportError);
      assert.isFalse(Tx.isOutcome(error));
      assert.include(
        error.message,
        `the transaction ${B} is in block 200, and has no receipt of it`,
      );
    }),
  );

  const C = hashOf(0xcc);
  it.effect.each([
    ["nothing", () => null],
    ["one that is in no block", () => transaction(C, 5)],
    ["one of another nonce", (block) => transaction(C, 4, block)],
    ["one of another account", (block) => ({ ...transaction(C, 5, block), from: bob })],
    [
      "one of a type that may count its nonces apart",
      (block) => ({ ...transaction(C, 5, block), type: "0x7f", to: null }),
    ],
    ["what is no transaction", () => ({ hash: C })],
  ] as ReadonlyArray<readonly [string, (block: MockChain.WireBlock) => unknown]>)(
    "the node names %s: the blocks are searched",
    ([, named]) =>
      Effect.gen(function* () {
        const node = takenAt(200, 300);
        node.state.named = () => named(node.chain.wireAt(200));
        const [got] = yield* ended(node);
        assert.strictEqual(got?.transactionHash, B);
      }),
  );

  it.effect("the recent blocks are looked at first, then half way between two", () =>
    Effect.gen(function* () {
      const node = takenAt(250, 300);
      yield* ended(node);
      // 7, 31 and 127 blocks behind the head, 300, then between 173 and 269
      const search = [293, 269, 173, 221, 245, 257, 251, 248, 249, 250];
      assert.deepStrictEqual(node.countedAt, search);
    }),
  );

  it.effect.each([
    ["another call", { value: "0x2" }, "Replaced"],
    ["other data", { input: "0x01" }, "Replaced"],
    ["nothing, to the account itself", { to: alice, value: "0x0" }, "Cancelled"],
  ] as const)("by %s: dropped, and named", ([, taker, reason]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(ended(takenAt(200, 300, taker)));
      assert.instanceOf(error, Tx.Dropped);
      assert.isTrue(Tx.isOutcome(error));
      assert.deepStrictEqual(
        [error.reason._tag, error.transaction, error.replacedBy],
        [reason, A, B],
      );
    }),
  );

  it.effect("and nothing says what it carried: lost, with the one that took it", () =>
    Effect.gen(function* () {
      const { contents: _, ...before } = kept;
      const error = yield* Effect.flip(ended(takenAt(200, 300), before));
      assert.instanceOf(error, Tx.Lost);
      assert.deepStrictEqual(error.reason, { _tag: "NonceTaken", replacedBy: B });
    }),
  );

  it.effect.each([-32000, -32603])(
    "no state of those blocks (%s): lost, with what it said",
    (code) =>
      Effect.gen(function* () {
        const node = takenAt(200, 300);
        node.state.refusal = RpcError.fromWire({ code, message: "missing trie node" });
        const error = yield* Effect.flip(ended(node));
        assert.instanceOf(error, Tx.Lost);
        assert.strictEqual(error.cause, node.state.refusal);
        // what is not known is absent
        assert.deepStrictEqual(error.reason, { _tag: "NonceTaken" });
        assert.include(error.message, "missing trie node");
        assert.include(error.message, "look in the wallet");
      }),
  );

  it.effect.each([
    [
      "does not answer",
      new TransportError.TransportError({ reason: { _tag: "Unreachable" }, message: "No answer" }),
    ],
    ["limits its requests", RpcError.fromWire({ code: -32005, message: "Too many requests" })],
    ["is behind another one", RpcError.fromWire({ code: -32000, message: "header not found" })],
    ["breaks", RpcError.fromWire({ code: -32603, message: "Internal error" })],
    ["answers a code of its own", RpcError.fromWire({ code: 4242, message: "Not now" })],
  ] as const)("and the node %s: it is asked again, and after a minute it fails", ([, refusal]) =>
    Effect.gen(function* () {
      const node = takenAt(200, 300);
      node.state.refusal = refusal;
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(kept));
        yield* until(() => counted(node) === 1);
        yield* untilOver(node, waiting);
        assert.strictEqual(yield* Effect.flip(Fiber.join(waiting)), refusal);
        // asked at first, then once each ten seconds, and not at each head
        assert.isAtMost(node.countedAt.length, 8);
        // it answers: the same wait, begun again
        node.state.refusal = undefined;
        const again = yield* Effect.forkChild(Tx.wait(kept));
        yield* settle;
        yield* untilOver(node, again);
        assert.strictEqual((yield* Fiber.join(again))[0]?.transactionHash, B);
      }).pipe(node.provide);
    }),
  );

  it.effect("and the node does not have that block yet: it is asked for again", () =>
    Effect.gen(function* () {
      const node = takenAt(200, 300);
      node.state.tags.set(hex(200), null);
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(kept));
        yield* until(() => counted(node) === 1);
        yield* tenSecondsLater(node, () => node.countedAt.length > 1);
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        node.state.tags.clear();
        yield* untilOver(node, waiting);
        assert.strictEqual((yield* Fiber.join(waiting))[0]?.transactionHash, B);
      }).pipe(node.provide);
    }),
  );

  /** The clock of the machine, at the time of the last block. */
  const onTime = (node: Node) => TestClock.setTime(Number(node.chain.wireAt().timestamp) * 1000);

  const unreadable = (message: string) => RpcError.fromWire({ code: -32000, message });

  /** A wait that is cut after eight seconds and begun again. The chain has a block each 12 seconds. */
  const cut = (node: Node) =>
    Effect.gen(function* () {
      const waiting = yield* Tx.wait(kept).pipe(
        Effect.result,
        Effect.timeoutOption("8 seconds"),
        Effect.repeat({ until: Option.isSome }),
        Effect.forkChild({ startImmediately: true }),
      );
      yield* settle;
      let seconds = 0;
      while (waiting.pollUnsafe() === undefined && seconds < 300) {
        seconds++;
        if (seconds % 12 === 0) node.chain.mine();
        yield* TestClock.adjust("1 second");
        yield* settle;
      }
      assert.isDefined(waiting.pollUnsafe(), "no wait came to an end");
      return { seconds, ended: Option.getOrThrow(yield* Fiber.join(waiting)) };
    }).pipe(node.provide);

  it.effect.each([
    ["another call", "0x2"],
    ["the same call, sped up", "0x1"],
  ] as const)("in a final block by %s: the first look says it, in one request", ([, value]) =>
    Effect.gen(function* () {
      const node = takenAt(290, 301, { value });
      node.state.named = () => ({ ...transaction(B, 5, node.chain.wireAt(290)), value });
      node.state.final = () => 290;
      const { ended, seconds } = yield* cut(node);
      assert.strictEqual(seconds, 0);
      if (value === "0x1") {
        assert.strictEqual(Result.getOrThrow(ended)[0]?.transactionHash, B);
      } else {
        const error = Result.getOrThrow(Result.flip(ended));
        assert.instanceOf(error, Tx.Dropped);
        assert.strictEqual(error.replacedBy, B);
      }
      // at the head, then at the final block
      assert.strictEqual(node.count("eth_getTransactionCount"), 2);
    }),
  );

  it.effect("a moment ago, and the wait is cut short each time: they end once it is final", () =>
    Effect.gen(function* () {
      const node = takenAt(299, 300, { value: "0x2" });
      yield* onTime(node);
      node.state.final = () => Number(node.chain.wireAt().number) - 20;
      const { ended, seconds } = yield* cut(node);
      assert.instanceOf(Result.getOrThrow(Result.flip(ended)), Tx.Dropped);
      // twenty blocks of twelve seconds, and what is left of the wait that hears of the last one
      assert.isAtLeast(seconds, 240);
      assert.isAtMost(seconds, 250);
    }),
  );

  // Each is a hundred blocks deep, at a head of this second: only the final block is a proof.
  it.effect.each([
    ["the final block is the one before it", { final: () => 199 }],
    ["the node has no final block", {}],
    ["the node refuses the tag", { countAtFinal: Effect.fail(unreadable("invalid block tag")) }],
    ["the node answers nothing for the tag", { countAtFinal: Effect.succeed(null) }],
    [
      "the node no longer has the state of the final block",
      { countAtFinal: Effect.fail(unreadable("missing trie node")) },
    ],
  ] as ReadonlyArray<readonly [string, Partial<Pick<Node["state"], "final" | "countAtFinal">>]>)(
    "and %s: ten seconds are waited for",
    ([, says]) =>
      Effect.gen(function* () {
        const node = takenAt(200, 300, { value: "0x2" });
        yield* onTime(node);
        Object.assign(node.state, says);
        yield* Effect.gen(function* () {
          const waiting = yield* Effect.forkChild(Tx.wait(kept), { startImmediately: true });
          yield* settle;
          yield* TestClock.adjust("8 seconds");
          yield* settle;
          assert.isUndefined(waiting.pollUnsafe());
          yield* untilOver(node, waiting);
          assert.instanceOf(yield* Effect.flip(Fiber.join(waiting)), Tx.Dropped);
        }).pipe(node.provide);
      }),
  );

  it.effect("on a chain whose last block is final: the first look says it", () =>
    Effect.gen(function* () {
      const node = takenAt(299, 300, { value: "0x2" });
      node.state.final = () => 299;
      const { ended, seconds } = yield* cut(node);
      assert.instanceOf(Result.getOrThrow(Result.flip(ended)), Tx.Dropped);
      assert.strictEqual(seconds, 0);
    }),
  );

  it.effect(
    "and by the transaction itself, whose receipt is late: its receipt, once it comes",
    () =>
      Effect.gen(function* () {
        const node = takenAt(299, 300);
        const block = node.chain.wireAt(299);
        node.state.final = () => Number(node.chain.wireAt().number);
        node.state.blocks.set(299, [transaction(A, 5, block)]);
        node.state.transactions.set(A, transaction(A, 5, block));
        yield* Effect.gen(function* () {
          const waiting = yield* Effect.forkChild(Tx.wait(kept), { startImmediately: true });
          yield* settle;
          yield* TestClock.adjust("8 seconds");
          yield* settle;
          assert.isUndefined(waiting.pollUnsafe());
          node.state.receipts.set(A, receipt(A, block));
          yield* untilOver(node, waiting);
          assert.strictEqual((yield* Fiber.join(waiting))[0]?.transactionHash, A);
        }).pipe(node.provide);
      }),
  );

  it.effect("ten seconds count, and not the heads alone: a chain may have four a second", () =>
    Effect.gen(function* () {
      const node = takenAt(298, 300);
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(kept));
        yield* until(() => counted(node) === 1);
        for (const look of [2, 3, 4, 5, 6, 7, 8, 9, 10])
          yield* nextHead(node, () => counted(node) === look);
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        assert.deepStrictEqual(node.countedAt, []);
        yield* nextHead(node, () => waiting.pollUnsafe() !== undefined);
        assert.strictEqual((yield* Fiber.join(waiting))[0]?.transactionHash, B);
      }).pipe(node.provide);
    }),
  );

  it.effect("the ten seconds are in a row: a head at which it is free starts them over", () =>
    Effect.gen(function* () {
      const node = takenAt(298, 300);
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(kept));
        yield* until(() => counted(node) === 1);
        // a node that is behind another one at the same address
        node.state.count = 5;
        yield* tenSecondsLater(node, () => counted(node) === 2);
        node.state.count = 6;
        yield* nextHead(node, () => counted(node) === 3);
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        assert.deepStrictEqual(node.countedAt, []);
        yield* untilOver(node, waiting);
        assert.strictEqual((yield* Fiber.join(waiting))[0]?.transactionHash, B);
      }).pipe(node.provide);
    }),
  );

  it.effect("the chain is shorter than when the nonce was free: the search holds", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.chain.mine(20);
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(kept));
        yield* until(() => counted(node) === 1);
        // free at block 22; then fifteen blocks are gone, and another call takes it in block 6
        node.chain.reorg(18, 3);
        const block = node.chain.wireAt(6);
        node.state.count = 6;
        node.state.passedAt = 6;
        node.state.blocks.set(6, [{ ...transaction(B, 5, block), value: "0x2" }]);
        node.state.receipts.set(B, receipt(B, block));
        yield* TestClock.adjust("1 second");
        yield* settle;
        yield* untilOver(node, waiting);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Dropped);
        assert.strictEqual(error.replacedBy, B);
      }).pipe(node.provide);
    }),
  );
});

describe("Tx.wait: over, when a chain proves it", { concurrent: true }, () => {
  const B = hashOf(0xbb);
  const C = hashOf(0xcc);
  const said = (hashes: ReadonlyArray<Hash.Hash>, nonces: ReadonlyArray<number>) =>
    ({
      _tag: "Transactions",
      hashes,
      nonces,
      contents: hashes.map(() => contentOf({ to: bob, data: "0x", value: 1n })),
      from: alice,
      chainId: 1,
    }) satisfies Tx.Transactions;

  /** What a transaction of a later type holds beside. */
  const envelope = {
    chainId: "0x1",
    yParity: "0x0",
    accessList: [],
    maxFeePerGas: "0x1",
    maxPriorityFeePerGas: "0x1",
  };

  /** Another call of alice takes nonce 5, in the block at the head. */
  const replace = (node: Node, by = B) => {
    const block = node.chain.wireAt();
    node.state.count = 6;
    node.state.passedAt = Number(block.number);
    node.state.blocks.set(node.state.passedAt, [{ ...transaction(by, 5, block), value: "0x2" }]);
    node.state.receipts.set(by, receipt(by, block));
    return block;
  };

  it.effect("what took its nonce is waited for, as deep as asked", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const at = Number(replace(node).number);
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(said([A], [5]), { confirmations: 5 }));
        yield* until(() => node.atHead.count === 1);
        // two deep, then three, then four
        for (const _ of [2, 3, 4]) {
          node.chain.mine();
          yield* TestClock.adjust("10 seconds");
          yield* settle;
          assert.isUndefined(waiting.pollUnsafe());
        }
        yield* nextHead(node, () => waiting.pollUnsafe() !== undefined);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Dropped);
        assert.deepStrictEqual([error.reason._tag, error.replacedBy], ["Replaced", B]);
        // that of what took the nonce is no receipt of what was sent
        assert.deepStrictEqual(error.receipts, []);
        assert.strictEqual(Number(node.chain.wireAt().number) - at + 1, 5);
      }).pipe(node.provide);
    }),
  );

  it.effect("a reorg takes what replaced it, and it is mined after all: its receipt", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      replace(node);
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(said([A], [5]), { confirmations: 5 }));
        yield* until(() => node.atHead.count === 1);
        yield* tenSecondsLater(node, () => node.count("eth_getTransactionReceipt") >= 2);
        yield* settle;
        node.chain.reorg(2);
        const mined = node.chain.wireAt();
        node.state.receipts.delete(B);
        node.state.receipts.set(A, receipt(A, mined));
        yield* TestClock.adjust("1 second");
        yield* settle;
        yield* untilOver(node, waiting);
        const [got] = yield* Fiber.join(waiting);
        assert.deepStrictEqual([got?.transactionHash, got?.blockHash], [A, mined.hash]);
      }).pipe(node.provide);
    }),
  );

  it.effect("one is replaced and another is on its way: the wait goes on, then says both", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      replace(node, C);
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(said([A, B], [5, 6])));
        yield* until(() => node.atHead.count === 1);
        for (const _ of [1, 2, 3, 4]) {
          node.chain.mine();
          yield* TestClock.adjust("10 seconds");
          yield* settle;
          assert.isUndefined(waiting.pollUnsafe());
        }
        node.chain.mine();
        node.state.receipts.set(B, receipt(B, node.chain.wireAt()));
        yield* TestClock.adjust("1 second");
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Dropped);
        assert.deepStrictEqual([error.transaction, error.replacedBy], [A, C]);
        assert.deepStrictEqual(
          error.receipts.map((one) => one.transactionHash),
          [B],
        );
      }).pipe(node.provide);
    }),
  );

  it.effect("one is replaced and another reverted: the revert, with its receipt", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const block = replace(node, C);
      node.state.receipts.set(B, { ...receipt(B, block), status: "0x0" });
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(said([A, B], [5, 6])));
        yield* settle;
        yield* untilOver(node, waiting);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Reverted);
        assert.strictEqual(error.call, 1);
        assert.deepStrictEqual(
          error.receipts.map((one) => [one.transactionHash, one.status]),
          [[B, "reverted"]],
        );
      }).pipe(node.provide);
    }),
  );

  it.effect("one is lost and another reverted: lost, with the receipt of the other", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.receipts.set(B, { ...receipt(B, node.chain.wireAt()), status: "0x0" });
      const { nonces: _, contents: __, ...pending } = said([A, B], []);
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(pending));
        yield* settle;
        yield* untilOver(node, waiting);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Lost);
        assert.isFalse(Tx.isOutcome(error));
        assert.strictEqual(error.transaction, A);
        assert.deepStrictEqual(
          error.receipts.map((one) => one.status),
          ["reverted"],
        );
      }).pipe(node.provide);
    }),
  );

  it.effect("one is lost and the next waits behind its nonce: the wait ends", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const { nonces: _, contents: __, ...pending } = said([A, B], []);
      node.state.transactions.set(B, transaction(B, 6));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(pending));
        yield* settle;
        yield* untilOver(node, waiting);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Lost);
        assert.deepStrictEqual([error.reason._tag, error.transaction], ["UnknownTransaction", A]);
      }).pipe(node.provide);
    }),
  );

  it.effect(
    "a third one took the nonce, and the node still has the other: that third one is it",
    () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        const C = hashOf(0xcc);
        replace(node);
        node.state.transactions.set(C, transaction(C, 5));
        yield* Effect.gen(function* () {
          const waiting = yield* Effect.forkChild(Tx.wait({ ...said([A], [5]), others: [[C]] }));
          yield* settle;
          yield* untilOver(node, waiting);
          const error = yield* Effect.flip(Fiber.join(waiting));
          assert.instanceOf(error, Tx.Dropped);
          assert.deepStrictEqual([error.reason._tag, error.replacedBy], ["Replaced", B]);
        }).pipe(node.provide);
      }),
  );

  it.effect("forgotten at two heads, then its nonce taken: the two are counted apart", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, transaction(A, 5));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => node.atHead.count === 1);
        node.state.transactions.delete(A);
        yield* nextHead(node, () => node.count("eth_getTransactionCount") === 2);
        yield* TestClock.adjust("118 seconds");
        const looks = () => node.count("eth_getTransactionByHash");
        for (const look of [2, 3]) yield* nextHead(node, () => looks() === look);
        node.chain.mine();
        replace(node);
        yield* TestClock.adjust("1 second");
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        yield* tenSecondsLater(node, () => waiting.pollUnsafe() !== undefined);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Dropped);
        assert.strictEqual(error.replacedBy, B);
      }).pipe(node.provide);
    }),
  );

  it.effect.each([
    ["by its hash", true],
    ["in the block that took the nonce", false],
  ] as const)(
    "the node has it in a block, %s, and never its receipt: it fails after a minute, and says so",
    ([, byHash]) =>
      Effect.gen(function* () {
        const node = scriptedNode();
        const block = node.chain.wireAt();
        const own = transaction(A, 5, block);
        node.state.count = 6;
        node.state.passedAt = Number(block.number);
        node.state.blocks.set(node.state.passedAt, [own]);
        if (byHash) node.state.transactions.set(A, own);
        yield* Effect.gen(function* () {
          const waiting = yield* Effect.forkChild(Tx.wait(said([A], [5])));
          yield* settle;
          yield* untilOver(node, waiting);
          const error = yield* Effect.flip(Fiber.join(waiting));
          assert.instanceOf(error, TransportError.TransportError);
          assert.include(error.message, `the transaction ${A} is in block ${BigInt(block.number)}`);
          assert.include(error.message, "has no receipt of it");
          // looked for once each ten seconds at most, and not at all when the hash says it
          assert.isAtMost(node.countedAt.length, byHash ? 0 : 30);
        }).pipe(node.provide);
      }),
  );

  it.effect.each([
    [
      "other blobs",
      {
        type: "0x3",
        maxFeePerBlobGas: "0x1",
        blobVersionedHashes: [hashOf(0x01)],
      },
    ],
    [
      "other delegations",
      {
        type: "0x4",
        authorizationList: [
          { chainId: "0x1", address: bob, nonce: "0x0", yParity: "0x0", r: "0x1", s: "0x1" },
        ],
      },
    ],
  ] as const)("the same call with %s is another one", ([, more]) =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const block = replace(node);
      node.state.blocks.set(node.state.passedAt, [
        { ...transaction(B, 5, block), ...envelope, ...more },
      ]);
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(said([A], [5])));
        yield* settle;
        yield* untilOver(node, waiting);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Dropped);
        assert.deepStrictEqual([error.reason._tag, error.replacedBy], ["Replaced", B]);
      }).pipe(node.provide);
    }),
  );
});

describe(
  "Tx.wait: the first of two that its signer sent at a nonce is in a block",
  { concurrent: true },
  () => {
    const B = hashOf(0xbb);
    /** B went out in the place of A, with more fees. */
    const sped: Tx.Transactions = {
      _tag: "Transactions",
      hashes: [B],
      others: [[A]],
      nonces: [5],
      fields: [{ nonce: 5 }],
      contents: [contentOf({ to: bob, data: "0x", value: 1n })],
      from: alice,
      chainId: 1,
    };

    /** One of the two is in the block at the head. */
    const include = (node: Node, hash: Hash.Hash) => {
      const block = node.chain.wireAt();
      node.state.count = 6;
      node.state.passedAt = Number(block.number);
      node.state.transactions.set(hash, transaction(hash, 5, block));
      node.state.receipts.set(hash, receipt(hash, block));
    };

    /** A wait that has seen the first one in its block, which a reorg then takes back. */
    const takenBack = (node: Node) =>
      Effect.gen(function* () {
        include(node, A);
        const waiting = yield* Effect.forkChild(Tx.wait(sped, { confirmations: 3 }));
        yield* until(() => node.count("eth_getTransactionByHash") === 1);
        yield* settle;
        node.chain.reorg(1);
        node.state.count = 5;
        node.state.receipts.clear();
        node.state.transactions.clear();
        return waiting;
      });

    it.effect("a reorg, and the other one is mined: it is found by its hash", () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        yield* Effect.gen(function* () {
          const waiting = yield* takenBack(node);
          node.chain.mine();
          include(node, B);
          yield* TestClock.adjust("1 second");
          yield* settle;
          for (const _ of [2, 3]) {
            node.chain.mine();
            yield* TestClock.adjust("1 second");
            yield* settle;
          }
          const [got] = yield* Fiber.join(waiting);
          assert.strictEqual(got?.transactionHash, B);
          // no block was searched for what took the nonce
          assert.deepStrictEqual(node.countedAt, []);
        }).pipe(node.provide);
      }),
    );

    it.effect("a reorg, and the node has neither: no sign that they are lost", () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        yield* Effect.gen(function* () {
          const waiting = yield* takenBack(node);
          for (let head = 0; head < 20; head++) {
            node.chain.mine();
            yield* TestClock.adjust("10 seconds");
            yield* settle;
          }
          assert.isUndefined(waiting.pollUnsafe());
          yield* Fiber.interrupt(waiting);
        }).pipe(node.provide);
      }),
    );

    it.effect(
      "and the node has no receipt of it: asked again for a minute, then that failure",
      () =>
        Effect.gen(function* () {
          const node = scriptedNode();
          include(node, A);
          node.state.receipts.clear();
          yield* Effect.gen(function* () {
            const waiting = yield* Effect.forkChild(Tx.wait(sped));
            yield* until(() => node.count("eth_getTransactionByHash") > 0);
            yield* untilOver(node, waiting);
            const error = yield* Effect.flip(Fiber.join(waiting));
            assert.instanceOf(error, TransportError.TransportError);
            assert.include(error.message, `${A} is in block`);
            assert.include(error.message, "has no receipt of it");
          }).pipe(node.provide);
        }),
    );
  },
);

describe("Tx.wait: what a failure rests on is looked at once more", { concurrent: true }, () => {
  const X = hashOf(0xcc);
  const both: Tx.Transactions = {
    _tag: "Transactions",
    hashes: [A, X],
    nonces: [5, 6],
    contents: [1n, 3n].map((value) => contentOf({ to: bob, data: "0x", value })),
    from: alice,
    chainId: 1,
  };
  const reverted = (hash: Hash.Hash, block: MockChain.WireBlock) => ({
    ...receipt(hash, block),
    status: "0x0",
  });

  it.effect("a reorg between the first receipts and the first head: it is mined after all", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.receipts.set(A, reverted(A, node.chain.wireAt()));
      yield* Effect.gen(function* () {
        // right after the first receipts were read, and before any head
        let asked = 0;
        node.state.answered = Effect.sync(() => {
          if (++asked !== 2) return;
          node.chain.reorg(1, 2);
          node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
        });
        const waiting = yield* Effect.forkChild(Tx.wait(both));
        yield* until(() => asked === 2);
        yield* settle;
        node.chain.mine();
        node.state.receipts.set(X, receipt(X, node.chain.wireAt()));
        yield* untilOver(node, waiting);
        assert.deepStrictEqual(
          (yield* Fiber.join(waiting)).map((one) => [one.transactionHash, one.status]),
          [
            [A, "success"],
            [X, "success"],
          ],
        );
      }).pipe(node.provide);
    }),
  );

  it.effect("a revert in a block that the node does not have yet proves nothing", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      // the receipts come from a machine that is ninety blocks ahead of the one of the blocks
      const ahead = MockChain.make({ length: 100 });
      node.state.receipts.set(A, reverted(A, ahead.wireAt(90)));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* settle;
        for (let head = 0; head < 2; head++) {
          node.chain.mine();
          yield* TestClock.adjust("12 seconds");
          yield* settle;
          assert.isUndefined(waiting.pollUnsafe());
        }
        node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
        yield* untilOver(node, waiting);
        assert.strictEqual((yield* Fiber.join(waiting)).status, "success");
      }).pipe(node.provide);
    }),
  );

  /** A node of the same URL stays on the fork that was left, and is the one that gives receipts. */
  const leftBehind = (stale: (node: Node) => void) =>
    Effect.gen(function* () {
      const node = scriptedNode();
      stale(node);
      return yield* Effect.gen(function* () {
        node.chain.reorg(1);
        const { nonces, hashes, contents, ...pending } = both;
        const waiting = yield* Effect.forkChild(
          Tx.wait(
            {
              ...pending,
              hashes: hashes.slice(0, 1),
              nonces: nonces!.slice(0, 1),
              contents: contents!.slice(0, 1),
            },
            { confirmations: 3 },
          ),
        );
        for (let head = 0; head < 4; head++) {
          node.chain.mine();
          yield* TestClock.adjust("10 seconds");
          yield* settle;
          assert.isUndefined(waiting.pollUnsafe());
        }
        return { node, waiting };
      }).pipe(node.provide);
    });

  const cases = {
    "it reverted": (node: Node) => {
      node.state.receipts.set(A, reverted(A, node.chain.wireAt()));
    },
    "it is mined": (node: Node) => {
      node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
    },
    "another one took its nonce": (node: Node) => {
      const block = node.chain.wireAt();
      const B = hashOf(0xbb);
      node.state.count = 6;
      node.state.passedAt = Number(block.number);
      node.state.blocks.set(node.state.passedAt, [{ ...transaction(B, 5, block), value: "0x2" }]);
      node.state.receipts.set(B, receipt(B, block));
    },
  };
  for (const [what, stale] of Object.entries(cases)) {
    it.effect(`${what}, says a node on the fork that was left: the wait goes on`, () =>
      Effect.gen(function* () {
        const { node, waiting } = yield* leftBehind(stale);
        // that node follows the chain at last, where it is a success
        node.state.receipts.clear();
        node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
        yield* untilOver(node, waiting);
        assert.deepStrictEqual(
          (yield* Fiber.join(waiting)).map((one) => [one.transactionHash, one.status]),
          [[A, "success"]],
        );
      }),
    );
  }

  it.effect("and that node never follows: after a minute, a failure that says it", () =>
    Effect.gen(function* () {
      const { node, waiting } = yield* leftBehind(cases["it reverted"]);
      yield* untilOver(node, waiting);
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, TransportError.TransportError);
      assert.isFalse(Tx.isOutcome(error));
      assert.include(error.message, A);
      assert.include(error.message, "gives another block");
    }),
  );

  it.effect("lost, then a reorg shows what took its nonce: dropped, with that one", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.count = 6;
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(both));
        for (const _ of [1, 2, 3]) {
          node.chain.mine();
          yield* TestClock.adjust("10 seconds");
          yield* settle;
        }
        // no block held it, so it is lost, and the other one is on its way
        assert.isUndefined(waiting.pollUnsafe());
        node.chain.reorg(1);
        cases["another one took its nonce"](node);
        for (const _ of [1, 2, 3]) {
          yield* TestClock.adjust("10 seconds");
          yield* settle;
          node.chain.mine();
        }
        node.state.receipts.set(X, receipt(X, node.chain.wireAt()));
        yield* untilOver(node, waiting);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Dropped);
        assert.deepStrictEqual(
          [error.transaction, error.replacedBy, error.receipts.map((one) => one.transactionHash)],
          [A, hashOf(0xbb), [X]],
        );
      }).pipe(node.provide);
    }),
  );
});

describe(
  "Tx.wait: what the signer that sent it from this program is told",
  { concurrent: true },
  () => {
    const B = hashOf(0xbb);
    const C = hashOf(0xcc);
    const said = (hashes: ReadonlyArray<Hash.Hash>, nonces: ReadonlyArray<number>) =>
      ({
        _tag: "Transactions",
        hashes,
        nonces,
        contents: hashes.map(() => contentOf({ to: bob, data: "0x", value: 1n })),
        from: alice,
        chainId: 1,
      }) satisfies Tx.Transactions;

    /** A signer of alice that sent these, and keeps what it hears. */
    const listening = (chainId = 1, sent = new Map<Hash.Hash, number>()) => {
      const told: Array<readonly [Hash.Hash, string, number | undefined, by?: Hash.Hash]> = [];
      const state = {
        looks: 0,
        quiet: Effect.void as Effect.Effect<void>,
        word: undefined as Lookout.Word | undefined,
      };
      const leave = Lookout.leave({
        account: alice,
        chainId,
        look: Effect.sync(() => void state.looks++),
        word: () => state.word,
        at: () => [],
        quiet: Effect.suspend(() => state.quiet),
        over: ({ hash, became, nonce, by }) => {
          told.push(by === undefined ? [hash, became, nonce] : [hash, became, nonce, by]);
          return sent.get(hash);
        },
      });
      return { told, state, leave };
    };

    /** What it is told by a wait that is over in the end. */
    const toldOf = (node: Node, pending: Tx.Transactions | Hash.Hash, signer = listening()) =>
      Effect.gen(function* () {
        yield* signer.leave;
        const waiting = yield* Effect.forkChild(Effect.exit(Tx.wait(pending as Tx.Transactions)));
        yield* settle;
        yield* untilOver(node, waiting);
        return signer.told;
      }).pipe(node.provide);

    /** What is at nonce 5 in the block at the head, which some node may not show. */
    const taken = (node: Node, by: object | undefined) => {
      const block = node.chain.wireAt();
      node.state.count = 6;
      node.state.passedAt = Number(block.number);
      if (by === undefined) return;
      node.state.blocks.set(node.state.passedAt, [{ ...transaction(B, 5, block), ...by }]);
      node.state.receipts.set(B, receipt(B, block));
    };

    it.effect("one is mined and one reverted: the second is over, and may be signed again", () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        const block = node.chain.wireAt();
        node.state.receipts.set(A, receipt(A, block));
        node.state.receipts.set(C, { ...receipt(C, block), status: "0x0" });
        assert.deepStrictEqual(yield* toldOf(node, said([A, C], [5, 6])), [
          [A, "mined", 5],
          [C, "outrun", 6],
        ]);
      }),
    );

    it.effect("replaced: the one that was waited for is over, not what took its nonce", () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        taken(node, { value: "0x2" });
        assert.deepStrictEqual(yield* toldOf(node, said([A], [5])), [[A, "outrun", 5, B]]);
      }),
    );

    it.effect("sped up: what is mined, by the hash that is", () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        taken(node, {});
        assert.deepStrictEqual(yield* toldOf(node, said([A], [5])), [[B, "mined", 5]]);
      }),
    );

    it.effect("its nonce is taken by what may do the same: it is over, and by which one", () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        taken(node, { type: "0x7f" });
        assert.deepStrictEqual(yield* toldOf(node, said([A], [5])), [[A, "outrun", 5, B]]);
      }),
    );

    it.effect("its nonce is taken by what nobody shows: it is over, and not lost", () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        taken(node, undefined);
        assert.deepStrictEqual(yield* toldOf(node, said([A], [5])), [[A, "outrun", 5]]);
      }),
    );

    it.effect("one is lost and the next waits behind it: both are", () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        node.state.transactions.set(C, transaction(C, 6));
        const { nonces: _, contents: __, ...pending } = said([A, C], []);
        assert.deepStrictEqual(yield* toldOf(node, pending), [
          [A, "lost", undefined],
          [C, "lost", 6],
        ]);
      }),
    );

    it.effect("lost: the failure says the nonce the signer sent it at", () =>
      Effect.gen(function* () {
        for (const sent of [new Map([[A, 5]]), new Map<Hash.Hash, number>()]) {
          const node = scriptedNode();
          const signer = listening(1, sent);
          yield* Effect.gen(function* () {
            yield* signer.leave;
            const waiting = yield* Effect.forkChild(Tx.wait(A));
            yield* settle;
            yield* untilOver(node, waiting);
            const error = yield* Effect.flip(Fiber.join(waiting));
            assert.instanceOf(error, Tx.Lost);
            const nonce = sent.get(A);
            assert.deepStrictEqual(error.reason, {
              _tag: "UnknownTransaction",
              ...(nonce !== undefined && { nonce }),
            });
            assert.strictEqual(error.message.includes("fields: { nonce: 5 }"), sent.has(A));
            assert.strictEqual(error.message.includes("look in the wallet"), !sent.has(A));
          }).pipe(node.provide);
        }
      }),
    );

    /** B went out in the place of A, and the node refuses B from then on. */
    const refusedInstead = Effect.gen(function* () {
      const signer = listening(1, new Map([[B, 5]]));
      signer.state.word = RpcError.fromWire({ code: -32000, message: "txpool is full" });
      yield* signer.leave;
      const waiting = yield* Effect.forkChild(Tx.wait({ ...said([A], [5]), others: [[B]] }));
      yield* settle;
      return { signer, waiting };
    });

    it.effect("lost with what was sent in its place: its signer is told of both", () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        yield* Effect.gen(function* () {
          const { signer, waiting } = yield* refusedInstead;
          yield* untilOver(node, waiting);
          const error = yield* Effect.flip(Fiber.join(waiting));
          assert.instanceOf(error, Tx.Lost);
          assert.deepStrictEqual(error.reason, { _tag: "UnknownTransaction", nonce: 5 });
          assert.deepStrictEqual(signer.told, [
            [A, "lost", 5],
            [B, "lost", 5],
          ]);
        }).pipe(node.provide);
      }),
    );

    for (const [what, hash] of [
      ["the first", A],
      ["the one in its place", B],
    ] as const) {
      it.effect(`the node has ${what} after all: nothing is lost`, () =>
        Effect.gen(function* () {
          const node = scriptedNode();
          yield* Effect.gen(function* () {
            const { signer, waiting } = yield* refusedInstead;
            node.state.transactions.set(hash, transaction(hash, 5));
            for (let head = 0; head < 20; head++) {
              node.chain.mine();
              yield* TestClock.adjust("10 seconds");
              yield* settle;
            }
            assert.isUndefined(waiting.pollUnsafe());
            assert.deepStrictEqual(signer.told, []);
            yield* Fiber.interrupt(waiting);
          }).pipe(node.provide);
        }),
      );
    }

    it.effect("its nonce is taken: the failure does not say to send it again there", () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        taken(node, undefined);
        const signer = listening(1, new Map([[A, 5]]));
        yield* Effect.gen(function* () {
          yield* signer.leave;
          const waiting = yield* Effect.forkChild(Tx.wait(said([A], [5])));
          yield* settle;
          yield* untilOver(node, waiting);
          const error = yield* Effect.flip(Fiber.join(waiting));
          assert.instanceOf(error, Tx.Lost);
          assert.deepStrictEqual(error.reason, { _tag: "NonceTaken" });
        }).pipe(node.provide);
      }),
    );

    it.effect("a signer on another chain is told nothing, and does not look", () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        node.state.receipts.set(C, receipt(C, node.chain.wireAt()));
        const signer = listening(5);
        assert.deepStrictEqual(yield* toldOf(node, C, signer), []);
        assert.deepStrictEqual(yield* toldOf(node, said([A], [5]).hashes[0]!, signer), []);
        assert.strictEqual(signer.state.looks, 0);
      }),
    );

    it.effect("it is to look at the second head, and at once when a reorg took it", () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        const signer = listening();
        yield* Effect.gen(function* () {
          yield* signer.leave;
          yield* Effect.forkChild(Tx.wait(said([A], [5])));
          yield* until(() => node.atHead.count === 1);
          yield* settle;
          assert.strictEqual(signer.state.looks, 0);
          // its nonce is free, and nothing waits at it
          yield* nextHead(node, () => node.count("eth_getTransactionCount") === 3);
          yield* settle;
          assert.strictEqual(signer.state.looks, 1);
        }).pipe(node.provide);

        const other = scriptedNode();
        const after = listening();
        yield* Effect.gen(function* () {
          yield* after.leave;
          other.state.receipts.set(A, receipt(A, other.chain.wireAt()));
          yield* Effect.forkChild(Tx.wait(said([A], [5]), { confirmations: 3 }));
          yield* until(() => other.count("eth_getBlockByNumber") === 1);
          yield* settle;
          other.chain.reorg(1, 2);
          other.state.receipts.delete(A);
          yield* TestClock.adjust("1 second");
          yield* settle;
          // the first head at which it is in no block
          assert.strictEqual(other.count("eth_getTransactionCount"), 1);
          assert.strictEqual(after.state.looks, 1);
        }).pipe(other.provide);
      }),
    );

    it.effect("the same on a node that hides it: its signer has just seen the node take it", () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        const signer = listening();
        // the look that ends just before the wait would say that it is lost
        signer.state.quiet = Effect.sync(() => void (signer.state.word = "here"));
        yield* Effect.gen(function* () {
          yield* signer.leave;
          const waiting = yield* Effect.forkChild(Tx.wait(said([A], [5])));
          yield* settle;
          for (let head = 0; head < 30; head++) {
            yield* TestClock.adjust("9 seconds");
            node.chain.mine();
            yield* TestClock.adjust("1 second");
            yield* settle;
          }
          assert.strictEqual(signer.state.word, "here");
          assert.isUndefined(waiting.pollUnsafe());
          assert.deepStrictEqual(signer.told, []);
          yield* Fiber.interrupt(waiting);
        }).pipe(node.provide);
      }),
    );

    it.effect(
      "before it is lost, a look that runs ends: what that one sent again is not lost",
      () =>
        Effect.gen(function* () {
          const node = scriptedNode();
          const signer = listening();
          const looking = yield* Deferred.make<void>();
          signer.state.quiet = Deferred.await(looking);
          yield* Effect.gen(function* () {
            yield* signer.leave;
            const waiting = yield* Effect.forkChild(Tx.wait(A));
            yield* settle;
            for (let head = 0; head < 20; head++) {
              yield* TestClock.adjust("9 seconds");
              node.chain.mine();
              yield* TestClock.adjust("1 second");
              yield* settle;
            }
            assert.isUndefined(waiting.pollUnsafe());
            assert.deepStrictEqual(signer.told, []);
            // the look has just sent it
            node.state.transactions.set(A, transaction(A, 5));
            yield* Deferred.succeed(looking, undefined);
            yield* settle;
            yield* TestClock.adjust("1 minute");
            assert.isUndefined(waiting.pollUnsafe());
            node.chain.mine();
            node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
            yield* TestClock.adjust("1 second");
            assert.strictEqual((yield* Fiber.join(waiting)).transactionHash, A);
            assert.deepStrictEqual(signer.told, [[A, "mined", 5]]);
          }).pipe(node.provide);
        }),
    );
  },
);

describe(
  "Tx.wait: a signer that names several transactions, and one is gone",
  { concurrent: true },
  () => {
    const [B, X] = [hashOf(0xbb), hashOf(0xcc)];
    const batch: Tx.Handle = {
      _tag: "Handle",
      kind: "eip5792",
      id: "0x1",
      from: alice,
      chainId: 1,
    };
    const included: Tx.Handle.Status = { _tag: "Included", hashes: [A, X] };
    type Said = Effect.Effect<Tx.Handle.Status, Signer.Error>;

    /** B and X are mined, and nobody has A: how the wait ends, the signer saying `then` once it is lost. */
    const ending = (then: (times: number) => Said) =>
      Effect.gen(function* () {
        const node = scriptedNode();
        for (const hash of [B, X])
          node.state.receipts.set(hash, receipt(hash, node.chain.wireAt()));
        let asked = 0;
        const signer = scripted({
          status: () =>
            Effect.suspend(() => (++asked === 1 ? Effect.succeed(included) : then(asked))),
        });
        return yield* Effect.gen(function* () {
          const waiting = yield* Effect.forkChild(Tx.wait(batch).pipe(signer.provide));
          yield* settle;
          yield* untilOver(node, waiting);
          const ended = yield* Effect.result(Fiber.join(waiting));
          const receipts = (all: ReadonlyArray<{ readonly transactionHash: Hash.Hash }>) =>
            all.map((one) => one.transactionHash);
          if (ended._tag === "Success") return { asked, paid: receipts(ended.success) };
          const error = ended.failure;
          assert(error._tag === "TxLost" || error._tag === "TxDropped");
          return { asked, failed: [error._tag, error.reason._tag, receipts(error.receipts)] };
        }).pipe(node.provide);
      });

    it.effect("it names another one in its place: the receipts of the two", () =>
      Effect.gen(function* () {
        const again = { _tag: "Included", hashes: [B, X] } as const;
        const { paid } = yield* ending(() => Effect.succeed(again));
        assert.deepStrictEqual(paid, [B, X]);
      }),
    );

    it.effect("it goes on naming the same ones: lost, with the receipt of the other", () =>
      Effect.gen(function* () {
        const { asked, failed } = yield* ending(() => Effect.succeed(included));
        assert.deepStrictEqual(failed, ["TxLost", "UnknownTransaction", [X]]);
        assert.isAtLeast(asked, 4);
      }),
    );

    it.effect(
      "it has proved that the calls will not be made: the receipt that was read stays",
      () =>
        Effect.gen(function* () {
          const { failed } = yield* ending(() => Effect.succeed({ _tag: "Dropped" }));
          assert.deepStrictEqual(failed, ["TxDropped", "Replaced", [X]]);
        }),
    );

    it.effect("it forgot the batch: lost, with the receipt that was read", () =>
      Effect.gen(function* () {
        const forgot = new Signer.Error({
          reason: { _tag: "UnknownBatch" },
          message: "No such batch",
        });
        const { failed } = yield* ending(() => Effect.fail(forgot));
        assert.deepStrictEqual(failed, ["TxLost", "UnknownBatch", [X]]);
      }),
    );
  },
);

describe(
  "Tx.wait: a signer that says that something took the place of its calls",
  { concurrent: true },
  () => {
    const [B, C] = [hashOf(0xbb), hashOf(0xcc)];
    const given: Tx.Handle = {
      _tag: "Handle",
      kind: "erc4337",
      id: "0x1",
      from: alice,
      chainId: 1,
    };
    const by = (replacedBy: Hash.Hash): Tx.Handle.Status => ({ _tag: "Dropped", replacedBy });
    const ours: Tx.Handle.Status = { _tag: "Included", hashes: [A] };

    const away = new Signer.Error({ reason: { _tag: "Unknown" }, message: "Try again later" });

    const inTheLastBlock = () => {
      const node = scriptedNode();
      node.state.receipts.set(B, receipt(B, node.chain.wireAt()));
      return node;
    };

    /**
     * A wait whose signer says what `says` holds at each look, or that it cannot when that is
     * nothing, on a node where B is in a block.
     */
    const waitingFor = (options?: Tx.WaitOptions, on: () => Node = inTheLastBlock) =>
      Effect.gen(function* () {
        const node = on();
        // the clock of the machine is at the time of the last block
        yield* TestClock.setTime(Number(node.chain.wireAt().timestamp) * 1000);
        const says: { status: Tx.Handle.Status | undefined } = { status: by(B) };
        let looks = 0;
        const signer = scripted({
          status: () =>
            Effect.suspend(() => {
              looks += 1;
              return Effect.fromNullishOr(says.status);
            }).pipe(Effect.mapError(() => away)),
        });
        const waiting = yield* Tx.wait(given, options).pipe(
          Effect.result,
          signer.provide,
          node.provide,
          Effect.forkChild({ startImmediately: true }),
        );
        yield* settle;
        const after = (seconds: number) =>
          Effect.gen(function* () {
            for (let second = 0; second < seconds; second++) {
              yield* TestClock.adjust("1 second");
              yield* settle;
            }
          });
        const mine = Effect.andThen(
          Effect.sync(() => node.chain.mine()),
          after(1),
        );
        const isOver = () => waiting.pollUnsafe() !== undefined;
        /** What the wait gave by now: the receipts, or the failure and what it names. */
        const ended = Effect.gen(function* () {
          assert.isTrue(isOver(), "the wait goes on");
          const result = yield* Fiber.join(waiting);
          if (result._tag === "Success") return result.success.map((one) => one.transactionHash);
          const error = result.failure;
          return error._tag === "TxDropped"
            ? [error._tag, error.reason._tag, error.replacedBy, error.handle, error.receipts]
            : [error._tag, error.message];
        }).pipe(Effect.map((all): ReadonlyArray<unknown> => all));
        return { node, says, after, mine, isOver, ended, looks: () => looks };
      });
    const dropped = (replacedBy: Hash.Hash | undefined) => [
      "TxDropped",
      "Replaced",
      replacedBy,
      { kind: "erc4337", id: "0x1" },
      [],
    ];

    it.effect("it says so for 15 seconds: dropped, with the transaction that it names", () =>
      Effect.gen(function* () {
        const { node, mine, after, isOver, ended } = yield* waitingFor();
        yield* mine;
        yield* after(13);
        assert.isFalse(isOver());
        // is it there for long already? asked once
        assert.strictEqual(node.count("eth_getTransactionReceipt"), 1);
        yield* after(3);
        assert.deepStrictEqual(yield* ended, dropped(B));
        // once more, and the block it is in: a node may be behind the one that gave the receipt
        assert.strictEqual(node.count("eth_getTransactionReceipt"), 2);
      }),
    );

    /** B is in the block 2, with so many on top of it. */
    const below = (count: number, final: number | undefined) => {
      const node = scriptedNode();
      node.state.receipts.set(B, receipt(B, node.chain.wireAt(2)));
      node.chain.mine(count);
      if (final !== undefined) node.state.final = () => final;
      return node;
    };

    it.effect.each([1, 3, "safe", "finalized"] as const)(
      "its block is final before the wait: dropped, and the signer is asked once (%s)",
      (confirmations) =>
        Effect.gen(function* () {
          const { node, isOver, ended, looks } = yield* waitingFor({ confirmations }, () =>
            below(2, 2),
          );
          assert.isTrue(isOver());
          assert.deepStrictEqual(yield* ended, dropped(B));
          assert.strictEqual(looks(), 1);
          assert.strictEqual(node.count("eth_getTransactionReceipt"), 1);
        }),
    );

    it.effect.each([
      ["the final block is the one before it", { final: 1 }],
      ["the node has no final block", {}],
      ["the node refuses the tag", { refused: true }],
      ["it is not as deep as asked", { final: 2, confirmations: 102 }],
      ["a reorg took its block", { final: 2, reorged: true }],
      ["a reorg takes it as the node says which one is final", { final: 2, late: true }],
    ] as ReadonlyArray<
      readonly [
        string,
        Partial<Record<"final" | "confirmations", number>> &
          Partial<Record<"reorged" | "refused" | "late", boolean>>,
      ]
    >)("a hundred blocks deep, and %s: the signer is asked again", ([, given]) =>
      Effect.gen(function* () {
        const { final, confirmations = 1, reorged, refused, late } = given;
        const { isOver, after } = yield* waitingFor({ confirmations }, () => {
          const node = below(100, final);
          if (reorged) node.chain.reorg(101);
          if (late) {
            node.state.final = () => {
              node.state.final = () => final!;
              node.chain.reorg(101);
              return final!;
            };
          }
          if (refused) {
            const refusal = RpcError.fromWire({ code: -32000, message: "invalid block tag" });
            node.state.tags.set("finalized", refusal);
          }
          return node;
        });
        yield* after(14);
        assert.isFalse(isOver());
      }),
    );

    it.effect("in the last block: not before it has another one on top", () =>
      Effect.gen(function* () {
        const { mine, after, isOver, ended } = yield* waitingFor();
        yield* after(55);
        assert.isFalse(isOver());
        yield* mine;
        assert.deepStrictEqual(yield* ended, dropped(B));
      }),
    );

    it.effect("or that one was the last for a minute, on a chain that makes no other", () =>
      Effect.gen(function* () {
        const { after, isOver, ended } = yield* waitingFor();
        // the 15 seconds, then the minute
        yield* after(74);
        assert.isFalse(isOver());
        yield* after(5);
        assert.deepStrictEqual(yield* ended, dropped(B));
      }),
    );

    it.effect("a reorg puts it in another last block: the minute starts over", () =>
      Effect.gen(function* () {
        const { node, after, isOver, ended } = yield* waitingFor();
        yield* after(70);
        node.chain.reorg(1);
        node.state.receipts.set(B, receipt(B, node.chain.wireAt()));
        yield* after(59);
        assert.isFalse(isOver());
        yield* after(6);
        assert.deepStrictEqual(yield* ended, dropped(B));
      }),
    );

    it.effect("a reorg takes its block away, and gives it back: the minute starts over", () =>
      Effect.gen(function* () {
        const { node, after, isOver, ended } = yield* waitingFor();
        yield* after(60);
        const inTheChain = receipt(B, node.chain.wireAt());
        // the node has it in a block that the chain does not have, for one look
        node.state.receipts.set(B, receipt(B, { ...node.chain.wireAt(), hash: hashOf(0xee) }));
        yield* after(5);
        node.state.receipts.set(B, inTheChain);
        yield* after(59);
        assert.isFalse(isOver());
        yield* after(6);
        assert.deepStrictEqual(yield* ended, dropped(B));
      }),
    );

    it.effect("the same when it names none: the node is asked nothing", () =>
      Effect.gen(function* () {
        const { node, says, after, isOver, ended } = yield* waitingFor();
        says.status = { _tag: "Dropped" };
        // what it said before was of another one: the 15 seconds are of this answer
        yield* after(17);
        assert.isFalse(isOver());
        yield* after(4);
        assert.deepStrictEqual(yield* ended, dropped(undefined));
        // the one it named at first
        assert.strictEqual(node.count("eth_getTransactionReceipt"), 1);
      }),
    );

    it.effect("confirmations: 3: not before what it names is that deep", () =>
      Effect.gen(function* () {
        const { mine, after, isOver, ended } = yield* waitingFor({ confirmations: 3 });
        yield* after(60);
        assert.isFalse(isOver());
        yield* mine;
        assert.isFalse(isOver());
        yield* mine;
        assert.deepStrictEqual(yield* ended, dropped(B));
      }),
    );

    it.effect('"finalized": not before its block is', () =>
      Effect.gen(function* () {
        const { node, mine, isOver, ended } = yield* waitingFor({ confirmations: "finalized" });
        node.state.tags.set("finalized", node.chain.wireAt(0));
        for (let block = 0; block < 30; block++) yield* mine;
        assert.isFalse(isOver());
        node.state.tags.set("finalized", node.chain.wireAt());
        yield* mine;
        assert.deepStrictEqual(yield* ended, dropped(B));
      }),
    );

    for (const [when, options, seconds] of [
      ["before the 15 seconds are over", {}, 10],
      ["before it is as deep as asked", { confirmations: 3 }, 60],
    ] as const) {
      it.effect(`a reorg gives the calls back, ${when}: their receipt`, () =>
        Effect.gen(function* () {
          const { node, says, after, mine, isOver, ended } = yield* waitingFor(options);
          yield* after(seconds);
          node.chain.reorg(1);
          node.state.receipts.delete(B);
          says.status = { _tag: "Pending" };
          for (let block = 0; block < 5; block++) yield* mine;
          assert.isFalse(isOver());
          node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
          says.status = ours;
          for (let block = 0; block < 3; block++) yield* mine;
          assert.deepStrictEqual(yield* ended, [A]);
        }),
      );
    }

    for (const [what, status, goOn] of [
      ["it cannot say", undefined, true],
      ["it says that they are on their way", { _tag: "Pending" }, false],
    ] as const) {
      it.effect(`${what}, in between: the 15 seconds ${goOn ? "go on" : "start over"}`, () =>
        Effect.gen(function* () {
          const { says, mine, after, isOver, ended } = yield* waitingFor();
          yield* mine;
          yield* after(4);
          says.status = status;
          yield* after(5);
          says.status = by(B);
          yield* after(4);
          assert.isFalse(isOver());
          yield* after(3);
          assert.strictEqual(isOver(), goOn);
          yield* after(20);
          assert.deepStrictEqual(yield* ended, dropped(B));
        }),
      );
    }

    it.effect("it says so in between: the minute that it could not say starts over", () =>
      Effect.gen(function* () {
        const { says, mine, after, isOver, ended } = yield* waitingFor({ confirmations: 3 });
        says.status = undefined;
        yield* after(50);
        says.status = by(B);
        yield* after(20);
        says.status = undefined;
        yield* after(50);
        assert.isFalse(isOver());
        says.status = by(B);
        yield* after(20);
        yield* mine;
        yield* mine;
        assert.deepStrictEqual(yield* ended, dropped(B));
      }),
    );

    it.effect("a reorg puts it in another transaction: the 15 seconds start over", () =>
      Effect.gen(function* () {
        const { node, says, mine, after, isOver, ended } = yield* waitingFor();
        yield* after(12);
        node.state.receipts.delete(B);
        node.state.receipts.set(C, receipt(C, node.chain.wireAt()));
        says.status = by(C);
        yield* mine;
        yield* after(12);
        assert.isFalse(isOver());
        yield* after(8);
        assert.deepStrictEqual(yield* ended, dropped(C));
      }),
    );

    it.effect("the chain does not have the block of its receipt: the wait goes on", () =>
      Effect.gen(function* () {
        const { node, mine, after, isOver, ended } = yield* waitingFor();
        // one machine of the node is on the block that a reorg took away
        node.chain.reorg(1);
        yield* mine;
        yield* after(40);
        assert.isFalse(isOver());
        node.state.receipts.set(B, receipt(B, node.chain.wireAt()));
        yield* mine;
        assert.deepStrictEqual(yield* ended, dropped(B));
      }),
    );

    for (const [seconds, answers] of [
      [20, true],
      [85, false],
    ] as const) {
      it.effect(`the node refuses its receipt for ${seconds} seconds: it is asked again`, () =>
        Effect.gen(function* () {
          const { node, mine, after, isOver, ended } = yield* waitingFor();
          yield* mine;
          node.state.gate = Effect.fail(
            RpcError.fromWire({ code: -32005, message: "Too many requests" }),
          );
          yield* after(Math.min(seconds, 70));
          assert.isFalse(isOver());
          yield* after(seconds - Math.min(seconds, 70));
          node.state.gate = Effect.void;
          if (answers) yield* after(5);
          // a minute, as for a signer that cannot say
          assert.deepStrictEqual(
            yield* ended,
            answers ? dropped(B) : ["RpcError", "Too many requests"],
          );
        }),
      );
    }

    it.effect("it names one that is in no block: after a minute, that is the failure", () =>
      Effect.gen(function* () {
        const { node, after, isOver, ended } = yield* waitingFor();
        node.state.receipts.delete(B);
        yield* after(70);
        assert.isFalse(isOver());
        yield* after(15);
        assert.deepStrictEqual(yield* ended, [
          "SignerError",
          `The signer says that the transaction ${B} took the place of the calls of 0x1, and the node has no receipt of it`,
        ]);
      }),
    );
  },
);

describe("Tx.send: one signature after the other", { concurrent: true }, () => {
  it.effect("the second one is lost: the receipt of the first is in the failure", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
      const sent = { from: alice, chainId: 1 };
      const signer = scripted({
        account: alice,
        submit: ({ calls }) =>
          Effect.succeed(
            calls[0]?.value === 1n
              ? { _tag: "Transactions", hashes: [A], ...sent }
              : { _tag: "Handle", kind: "eip5792", id: "0x1", ...sent },
          ),
        status: () =>
          Effect.fail(
            new Signer.Error({ reason: { _tag: "UnknownBatch" }, message: "No such batch" }),
          ),
      });
      const calls = [
        { to: bob, value: 1n },
        { to: bob, value: 2n },
      ];
      const error = yield* Tx.send(calls, { batch: "never" }).pipe(
        Effect.flip,
        signer.provide,
        node.provide,
      );
      assert.instanceOf(error, Tx.Lost);
      assert.deepStrictEqual(
        error.receipts.map((one) => one.transactionHash),
        [A],
      );
      assert.strictEqual(error.cause?._tag, "SignerError");
    }),
  );
});

describe("Tx.wait: what the waits of a transport ask once", { concurrent: true }, () => {
  it.effect("a failure is no answer: whoever asks next sends the request again", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const head = node.chain.at();
      let times = 0;
      const refused = RpcError.fromWire({ code: -32005, message: "Too many requests" });
      const ask = once(
        head,
        "count",
        Effect.suspend(() => (++times === 1 ? Effect.fail(refused) : Effect.succeed(times))),
      );
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Effect.flip(ask), refused);
        assert.strictEqual(yield* ask, 2);
        assert.strictEqual(yield* ask, 2);
      }).pipe(node.provide);
    }),
  );

  it.effect.each(ways)("nor is it one later at that head, on a machine set %s", ([, skew]) =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const date = yield* dateSet;
      let times = 0;
      const refused = RpcError.fromWire({ code: -32005, message: "Too many requests" });
      const ask = once(
        node.chain.at(),
        "count",
        Effect.suspend(() => (++times === 1 ? Effect.fail(refused) : Effect.succeed(times))),
      );
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Effect.flip(ask), refused);
        yield* date.by(skew);
        assert.strictEqual(yield* ask, 2);
        yield* date.by(0);
        assert.strictEqual(yield* ask, 2);
      }).pipe(node.provide, date.provide);
    }),
  );

  it.effect("the first wait gives up: the others get the answer of its request", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      let times = 0;
      const answer = yield* Deferred.make<number>();
      const ask = once(
        node.chain.at(),
        "count",
        Effect.suspend(() => {
          times++;
          return Deferred.await(answer);
        }),
      ).pipe(node.provide);
      const first = yield* Effect.forkChild(ask, { startImmediately: true });
      const second = yield* Effect.forkChild(ask, { startImmediately: true });
      yield* Fiber.interrupt(first);
      yield* Deferred.succeed(answer, 7);
      assert.strictEqual(yield* Fiber.join(second), 7);
      assert.strictEqual(times, 1);
    }),
  );

  it.effect("the answers of the last four heads are kept, and no more", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const asked: Array<number> = [];
      const at = (number: number) =>
        once(
          { ...node.chain.at(), hash: hashOf(number) },
          "count",
          Effect.sync(() => void asked.push(number)),
        );
      yield* Effect.forEach([1, 2, 3, 4, 1, 5, 2, 3, 4, 5, 1], at).pipe(node.provide);
      assert.deepStrictEqual(asked, [1, 2, 3, 4, 5, 1]);
    }),
  );

  it.effect("is asked with the time of nobody: a first wait in a hurry fails no other", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      const ask = once(
        node.chain.at(),
        "count",
        within(
          { name: "The node" },
          "eth_getTransactionCount",
          Effect.as(Effect.sleep("300 millis"), 7),
        ),
      ).pipe(node.provide);
      const first = yield* Effect.forkChild(
        Effect.provideService(ask, Transport.Timeout, "50 millis"),
      );
      const second = yield* Effect.forkChild(ask);
      yield* TestClock.adjust("300 millis");
      assert.deepStrictEqual([yield* Fiber.join(first), yield* Fiber.join(second)], [7, 7]);
    }),
  );
});
