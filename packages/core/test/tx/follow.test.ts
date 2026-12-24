import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import {
  type Address,
  Block,
  type Hash,
  Revert,
  RpcError,
  Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { contentOf } from "../../src/internal/content.ts";
import * as MockChain from "../harness/mockChain.ts";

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
const scriptedNode = () => {
  const chain = MockChain.make({ length: 3 });
  const asked: Array<string> = [];
  const state = {
    receipts: new Map<string, unknown>(),
    transactions: new Map<string, unknown>(),
    /** What each block holds, by its number. */
    blocks: new Map<number, ReadonlyArray<unknown>>(),
    count: 5,
    /** The block in which the count became that one: at those before it, it is still 5. */
    passedAt: 0,
    /** What the count of an account at a numbered block fails with. */
    refusal: undefined as Transport.Error | undefined,
    /** What `eth_getBlockReceipts` answers. */
    blockReceipts: (_block: unknown): unknown => null,
    /** The blocks of "safe" and "finalized". */
    tags: new Map<string, unknown>(),
    /** Held before each receipt is answered. */
    gate: Effect.void as Effect.Effect<void>,
    /** What happens on the chain right after a receipt is answered. */
    answered: Effect.void as Effect.Effect<void>,
  };
  /** The blocks the count of the account was asked at, in order. */
  const countedAt: Array<number> = [];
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
      case "eth_getTransactionByHash":
        return Effect.succeed(state.transactions.get(String(first)) ?? null);
      case "eth_getTransactionCount": {
        if (second === "latest") return Effect.succeed(hex(state.count));
        const at = Number(second);
        countedAt.push(at);
        if (state.refusal !== undefined) return Effect.fail(state.refusal);
        return Effect.succeed(hex(at >= state.passedAt ? state.count : 5));
      }
      case "eth_call":
        return Effect.succeed("0x");
      case "eth_getBlockReceipts":
        return Effect.succeed(state.blockReceipts(first));
      case "eth_getBlockByNumber": {
        if (state.tags.has(String(first))) return Effect.succeed(state.tags.get(String(first)));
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
  return { chain, state, asked, countedAt, count, provide: Effect.provide(layer) };
};

type Node = ReturnType<typeof scriptedNode>;

/** Lets the other fibers run until `condition` holds. Everything here is in memory. */
const until = (condition: () => boolean) =>
  Effect.repeat(Effect.yieldNow, { until: () => condition() });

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
const settle = Effect.repeat(Effect.yieldNow, { times: 100 });

describe("Tx.wait: what is asked before any head", () => {
  const B = hashOf(0xbb);
  const C = hashOf(0xcc);
  const three = (nonces?: ReadonlyArray<number>): Tx.Transactions => ({
    _tag: "Transactions",
    hashes: [A, B, C],
    ...(nonces !== undefined && { nonces }),
    from: alice,
    chainId: 1,
  });

  it.effect("in a block: its receipt is the one request, and no head is read", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
      const got = yield* Tx.wait(A).pipe(node.provide);
      assert.strictEqual(got.transactionHash, A);
      assert.deepStrictEqual(node.asked, ["eth_getTransactionReceipt"]);
    }),
  );

  it.effect("confirmations: 3, and it is that deep: one more request, for where the chain is", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      // the chain has three blocks, and it is in the first
      node.state.receipts.set(A, receipt(A, node.chain.wireAt(0)));
      const got = yield* Tx.wait(A, { confirmations: 3 }).pipe(node.provide);
      assert.strictEqual(got.transactionHash, A);
      assert.deepStrictEqual(node.asked, ["eth_getTransactionReceipt", "eth_blockNumber"]);
    }),
  );

  it.effect("Tx.confirmations piped: the same as the key, and the key wins over it", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.receipts.set(A, receipt(A, node.chain.wireAt(0)));
      // piped, three deep: one more request, for where the chain is
      yield* Tx.wait(A).pipe(Tx.confirmations(3), node.provide);
      assert.deepStrictEqual(node.asked, ["eth_getTransactionReceipt", "eth_blockNumber"]);
      // the key says one: the receipt is enough
      node.asked.length = 0;
      yield* Tx.wait(A, { confirmations: 1 }).pipe(Tx.confirmations(3), node.provide);
      assert.deepStrictEqual(node.asked, ["eth_getTransactionReceipt"]);
    }),
  );

  for (const tag of ["safe", "finalized"] as const) {
    it.effect(`confirmations: "${tag}", and that block reached it: one more request, for it`, () =>
      Effect.gen(function* () {
        const node = scriptedNode();
        const mined = node.chain.wireAt(1);
        node.state.receipts.set(A, receipt(A, mined));
        node.state.tags.set(tag, mined);
        const got = yield* Tx.wait(A, { confirmations: tag }).pipe(node.provide);
        assert.strictEqual(got.blockHash, mined.hash);
        assert.deepStrictEqual(node.asked, ["eth_getTransactionReceipt", "eth_getBlockByNumber"]);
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
        yield* until(() => node.count("eth_getBlockByNumber") === 1);
        yield* settle;
        // At the first head, what was read a moment ago stands: nothing is asked again.
        assert.deepStrictEqual(node.asked, [
          "eth_getTransactionReceipt",
          "eth_blockNumber",
          "eth_getBlockByNumber",
        ]);
        yield* nextHead(node, () => node.count("eth_getBlockByNumber") === 2);
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(waiting)).blockHash, mined.hash);
        // two heads, and the receipt once more at the one that makes it deep enough
        assert.deepStrictEqual(node.asked.slice(3), [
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
        yield* until(() => node.count("eth_getTransactionCount") === 1);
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
      // the chain of the transport, which what was submitted is checked against, then the three
      assert.deepStrictEqual(node.asked, [
        "eth_chainId",
        "eth_getTransactionReceipt",
        "eth_getTransactionReceipt",
        "eth_getTransactionReceipt",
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
        yield* until(() => node.count("eth_getTransactionCount") === 1);
        yield* settle;
        assert.deepStrictEqual(node.asked.slice(4), [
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
        assert.deepStrictEqual(node.asked.slice(7), [
          "eth_getBlockByNumber",
          "eth_getTransactionReceipt",
        ]);
      }).pipe(node.provide);
    }),
  );
});

describe("Tx.wait: a nonce that is taken, and no receipt", () => {
  it.effect("at one head is a node that has the block before the receipt: it is not dropped", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, transaction(A, 5));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => node.count("eth_getTransactionCount") === 1);
        // It is mined: the count moved, and the node does not have the receipt yet.
        node.state.count = 6;
        yield* nextHead(node, () => node.count("eth_getTransactionCount") === 2);
        assert.isUndefined(waiting.pollUnsafe());
        node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        const got = yield* Fiber.join(waiting);
        assert.strictEqual(got.transactionHash, A);
        // nothing was looked for in the blocks: one head is not two
        assert.strictEqual(
          node.asked.filter((method) => method === "eth_getBlockByNumber").length,
          3,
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
        yield* until(() => node.count("eth_getTransactionCount") === 1);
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
        yield* until(() => node.count("eth_getTransactionCount") === 1);
        yield* tenSecondsLater(node, () => waiting.pollUnsafe() !== undefined);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Lost);
        assert.isFalse(Tx.isOutcome(error));
        assert.deepStrictEqual(
          [error.reason, error.transaction, error.replacedBy, error.cause],
          ["nonceTaken", A, undefined, undefined],
        );
      }).pipe(node.provide);
    }),
  );
});

// Such a type may hold a list of calls, and count its nonces its own way.
describe("Tx.wait: a transaction of a type with no name", () => {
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
        assert.deepStrictEqual([error.reason, error.transaction], ["unknownTransaction", A]);
      }).pipe(node.provide);
    }),
  );

  it.effect("known again, and forgotten again: the two minutes are counted from the start", () =>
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
        yield* TestClock.adjust("119 seconds");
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

  it.effect("that reverted and does not say what it carries is not run again: no reason", () =>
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
      assert.instanceOf(yield* reason, Revert.Unknown);
      assert.deepStrictEqual(node.asked, ["eth_getTransactionReceipt", "eth_getTransactionByHash"]);
      // one that leaves out its gas alone says enough to be run again
      node.state.transactions.set(A, strange(A, ["gas"], block));
      yield* reason;
      assert.strictEqual(node.asked.at(-1), "eth_call");
    }),
  );

  /** A transaction of a known type whose nonce is taken, and what the block that took it holds. */
  const taken = (inBlock: (block: MockChain.WireBlock) => ReadonlyArray<unknown>) =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, transaction(A, 5));
      return yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => node.count("eth_getTransactionCount") === 1);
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
        return [error._tag, error.reason, error.replacedBy];
      }).pipe(node.provide);
    });

  it.effect("one that took the nonce of another does not say whether it is the same call", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* taken((block) => [strange(B, calls, block)]), [
        "TxLost",
        "nonceTaken",
        B,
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
        ["TxDropped", "replaced", C],
      );
      // two that cannot be told apart: neither is named
      assert.deepStrictEqual(
        yield* taken((block) => [strange(B, calls, block), strange(C, calls, block)]),
        ["TxLost", "nonceTaken", undefined],
      );
    }),
  );
});

describe("Tx.wait: a hash the node has never heard of", () => {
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
        assert.deepStrictEqual([error.reason, error.transaction], ["unknownTransaction", A]);
      }).pipe(node.provide);
    }),
  );

  /** A wait on a transaction the node has, once its nonce was seen free. */
  const heardOf = (node: Node, pending: Tx.Transactions | Hash.Hash) =>
    Effect.gen(function* () {
      node.state.transactions.set(A, transaction(A, 5));
      const waiting = yield* Effect.forkChild(
        typeof pending === "string" ? Tx.wait(pending) : Tx.wait(pending),
      );
      yield* until(() => node.count("eth_getTransactionCount") === 1);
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

  it.effect("heard of, then forgotten with its nonce free: lost, at three heads in a row", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      yield* Effect.gen(function* () {
        const waiting = yield* heardOf(node, A);
        node.state.transactions.delete(A);
        yield* nextHead(node, () => node.count("eth_getTransactionCount") === 2);
        yield* TestClock.adjust("118 seconds");
        yield* nextHead(node, () => looks(node) === 2);
        yield* nextHead(node, () => looks(node) === 3);
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        yield* nextHead(node, () => waiting.pollUnsafe() !== undefined);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Lost);
        assert.deepStrictEqual([error.reason, error.transaction], ["unknownTransaction", A]);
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

  it.effect("whose signer said its nonce: a node that does not have it is no sign", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      yield* Effect.gen(function* () {
        // it went to a private relay: this node hears of it in its block
        const waiting = yield* heardOf(node, {
          _tag: "Transactions",
          hashes: [A],
          nonces: [5],
          fields: [{ nonce: 5 }],
          from: alice,
          chainId: 1,
        });
        node.state.transactions.delete(A);
        yield* TestClock.adjust("10 minutes");
        for (const _ of [1, 2, 3, 4]) {
          const before = node.count("eth_getTransactionCount");
          yield* nextHead(node, () => node.count("eth_getTransactionCount") > before);
        }
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        assert.strictEqual(looks(node), 0);
        yield* Fiber.interrupt(waiting);
      }).pipe(node.provide);
    }),
  );
});

describe("Tx.wait: a reorg that takes a transaction the node then does not have", () => {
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
});

describe("Tx.wait: when it looks", () => {
  it.effect("a wait that is slower than the blocks looks at the latest head only", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, transaction(A, 5));
      const gate = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        // asked for first, then looked at once, at the head the chain is at
        yield* until(() => node.count("eth_getTransactionCount") === 1);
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

  it.effect("a number of confirmations below one is one: a receipt is enough", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.receipts.set(A, receipt(A, node.chain.wireAt()));
      for (const confirmations of [0, -3, Number.NaN]) {
        const got = yield* Tx.wait(A, { confirmations }).pipe(node.provide);
        assert.strictEqual(got.transactionHash, A);
      }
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

describe("Tx.wait: the receipts of a block", () => {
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
        yield* until(() => node.count("eth_getTransactionCount") === 1);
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
        yield* until(() => node.count("eth_getTransactionCount") === 1);
        assert.strictEqual(node.count("eth_getTransactionReceipt"), 9);
        // The first eight are in the next block, the ninth in the one after.
        node.chain.mine();
        const first = node.chain.wireAt();
        node.state.blockReceipts = () => nine.slice(0, 8).map((hash) => receipt(hash, first));
        yield* TestClock.adjust("1 second");
        yield* until(() => node.count("eth_getBlockReceipts") === 1);
        yield* until(() => node.count("eth_getTransactionCount") === 2);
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
});

describe("Tx.wait: a nonce taken before the wait began", () => {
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
  const takenAt = (at: number, length: number, taker: object = {}) => {
    const node = scriptedNode();
    node.chain.mine(length - 3);
    node.state.count = 6;
    node.state.passedAt = at;
    const block = node.chain.wireAt(at);
    node.state.blocks.set(at, [{ ...transaction(B, 5, block), ...taker }]);
    node.state.receipts.set(B, receipt(B, block));
    return node;
  };

  /** The wait, through the two heads at which the nonce is seen taken. */
  const ended = (node: Node, pending = kept) =>
    Effect.gen(function* () {
      const waiting = yield* Effect.forkChild(Tx.wait(pending));
      yield* until(() => node.count("eth_getTransactionCount") === 1);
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

  it.effect("the recent blocks are looked at first, then half way between two", () =>
    Effect.gen(function* () {
      const node = takenAt(250, 300);
      yield* ended(node);
      // the head is at 300 when it looks: 7, 31 and 127 behind, then between 173 and 269
      assert.deepStrictEqual(node.countedAt, [293, 269, 173, 221, 245, 257, 251, 248, 249, 250]);
    }),
  );

  it.effect.each([
    ["another call", { value: "0x2" }, "replaced"],
    ["other data", { input: "0x01" }, "replaced"],
    ["nothing, to the account itself", { to: alice, value: "0x0" }, "cancelled"],
  ] as const)("by %s: dropped, and named", ([, taker, reason]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(ended(takenAt(200, 300, taker)));
      assert.instanceOf(error, Tx.Dropped);
      assert.isTrue(Tx.isOutcome(error));
      assert.deepStrictEqual([error.reason, error.transaction, error.replacedBy], [reason, A, B]);
    }),
  );

  it.effect("and nothing says what it carried: lost, with the one that took it", () =>
    Effect.gen(function* () {
      const { contents: _, ...before } = kept;
      const error = yield* Effect.flip(ended(takenAt(200, 300), before));
      assert.instanceOf(error, Tx.Lost);
      assert.deepStrictEqual([error.reason, error.replacedBy], ["nonceTaken", B]);
    }),
  );

  it.effect("and the node has no state of those blocks: lost, with what it said", () =>
    Effect.gen(function* () {
      const node = takenAt(200, 300);
      node.state.refusal = RpcError.fromWire({ code: -32000, message: "missing trie node" });
      const error = yield* Effect.flip(ended(node));
      assert.instanceOf(error, Tx.Lost);
      assert.strictEqual(error.cause, node.state.refusal);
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
  ] as const)("and the node %s: it is asked again, and after a minute it fails", ([, refusal]) =>
    Effect.gen(function* () {
      const node = takenAt(200, 300);
      node.state.refusal = refusal;
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(kept));
        yield* until(() => node.count("eth_getTransactionCount") === 1);
        yield* untilOver(node, waiting);
        assert.strictEqual(yield* Effect.flip(Fiber.join(waiting)), refusal);
        // asked once each ten seconds, and not at each head
        assert.isAtMost(node.countedAt.length, 7);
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
        yield* until(() => node.count("eth_getTransactionCount") === 1);
        yield* tenSecondsLater(node, () => node.countedAt.length > 0);
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        node.state.tags.clear();
        yield* untilOver(node, waiting);
        assert.strictEqual((yield* Fiber.join(waiting))[0]?.transactionHash, B);
      }).pipe(node.provide);
    }),
  );

  it.effect("ten seconds count, and not the heads alone: a chain may have four a second", () =>
    Effect.gen(function* () {
      const node = takenAt(200, 300);
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(kept));
        yield* until(() => node.count("eth_getTransactionCount") === 1);
        for (const look of [2, 3, 4, 5, 6, 7, 8, 9, 10])
          yield* nextHead(node, () => node.count("eth_getTransactionCount") === look);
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
      const node = takenAt(200, 300);
      const counted = () => node.count("eth_getTransactionCount") - node.countedAt.length;
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(kept));
        yield* until(() => counted() === 1);
        // a node that is behind another one at the same address
        node.state.count = 5;
        yield* tenSecondsLater(node, () => counted() === 2);
        node.state.count = 6;
        yield* nextHead(node, () => counted() === 3);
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
        yield* until(() => node.count("eth_getTransactionCount") === 1);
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

describe("Tx.wait: over, when a chain proves it", () => {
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
        yield* until(() => node.count("eth_getTransactionCount") === 1);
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
        assert.deepStrictEqual([error.reason, error.replacedBy], ["replaced", B]);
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
        yield* until(() => node.count("eth_getTransactionCount") === 1);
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
        yield* until(() => node.count("eth_getTransactionCount") === 1);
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
        assert.deepStrictEqual([error.reason, error.transaction], ["unknownTransaction", A]);
      }).pipe(node.provide);
    }),
  );

  it.effect("forgotten at two heads, then its nonce taken: the two are counted apart", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, transaction(A, 5));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => node.count("eth_getTransactionCount") === 1);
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
        assert.deepStrictEqual([error.reason, error.replacedBy], ["replaced", B]);
      }).pipe(node.provide);
    }),
  );
});

describe("Tx.wait: the first of two that its signer sent at a nonce is in a block", () => {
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

  it.effect("and the node has no receipt of it: asked again for a minute, then that failure", () =>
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
});
