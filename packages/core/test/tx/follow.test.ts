import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { type Address, Block, type Hash, Transport, Tx } from "../../src/index.ts";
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
    /** What `eth_getBlockReceipts` answers. */
    blockReceipts: (_block: unknown): unknown => null,
    /** The blocks of "safe" and "finalized". */
    tags: new Map<string, unknown>(),
    /** Held before each receipt is answered. */
    gate: Effect.void as Effect.Effect<void>,
    /** What happens on the chain right after a receipt is answered. */
    answered: Effect.void as Effect.Effect<void>,
  };
  const answer = (method: string, params: ReadonlyArray<unknown>): Effect.Effect<unknown> => {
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
      case "eth_getTransactionCount":
        return Effect.succeed(hex(state.count));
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
  return { chain, state, asked, count, provide: Effect.provide(layer) };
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
        node.state.blocks.set(Number(mined.number), [transaction(A, 5, mined)]);
        yield* TestClock.adjust("1 second");
        yield* until(() => node.count("eth_getTransactionCount") === 2);
        yield* nextHead(node, () => node.count("eth_getTransactionCount") === 3);
        // what took the nonce was looked for, and is the transaction itself
        assert.isUndefined(waiting.pollUnsafe());
        node.state.receipts.set(A, receipt(A, mined));
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(waiting)).blockHash, mined.hash);
      }).pipe(node.provide);
    }),
  );

  it.effect("at two heads, by a transaction no block since has: dropped, with no replacement", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, transaction(A, 5));
      node.state.count = 6;
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => node.count("eth_getTransactionCount") === 1);
        yield* nextHead(node, () => waiting.pollUnsafe() !== undefined);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Dropped);
        assert.deepStrictEqual([error.transaction, error.replacedBy], [A, undefined]);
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

  it.effect("forgotten by the node: dropped three heads and two minutes after it last had it", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      node.state.transactions.set(A, strange(A, calls));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => looks(node) === 1);
        yield* TestClock.adjust("5 minutes");
        yield* nextHead(node, () => looks(node) === 2);
        node.state.transactions.delete(A);
        for (const look of [3, 4, 5, 6]) yield* nextHead(node, () => looks(node) === look);
        // more than three heads without it, and five minutes into the wait
        assert.isUndefined(waiting.pollUnsafe());
        yield* TestClock.adjust("2 minutes");
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Dropped);
        assert.deepStrictEqual([error.transaction, error.replacedBy], [A, undefined]);
      }).pipe(node.provide);
    }),
  );

  it.effect("known again, and forgotten again: the three heads are counted from the start", () =>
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
        // two minutes with no head, then the first one without it
        yield* TestClock.adjust("2 minutes");
        yield* nextHead(node, () => looks(node) === 5);
        yield* settle;
        assert.isUndefined(waiting.pollUnsafe());
        yield* nextHead(node, () => looks(node) === 6);
        yield* nextHead(node, () => waiting.pollUnsafe() !== undefined);
        assert.instanceOf(yield* Effect.flip(Fiber.join(waiting)), Tx.Dropped);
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
        for (const look of [1, 2, 3]) yield* nextHead(node, () => looks(node) === look);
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
      node.state.blocks.set(Number(block.number), [
        strange(B, calls, block),
        strange(A, calls, block),
      ]);
      if (byHash) node.state.transactions.set(A, strange(A, calls, block));
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(said));
        yield* until(() => node.count("eth_getTransactionCount") >= 1);
        yield* nextHead(node, () => looks(node) === 1);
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
        node.state.blocks.set(Number(block.number), inBlock(block));
        yield* TestClock.adjust("1 second");
        yield* until(() => node.count("eth_getTransactionCount") === 2);
        yield* nextHead(node, () => waiting.pollUnsafe() !== undefined);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Dropped);
        return error.replacedBy;
      }).pipe(node.provide);
    });

  it.effect("one that took the nonce of another is what replaced it", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* taken((block) => [strange(B, calls, block)]), B);
    }),
  );

  it.effect("one with a nonce of its own that has the same number is not taken for it", () =>
    Effect.gen(function* () {
      const C = hashOf(0xcc);
      assert.strictEqual(
        yield* taken((block) => [
          strange(B, calls, block),
          { ...transaction(C, 5, block), value: "0x2" },
        ]),
        C,
      );
      // two that cannot be told apart: neither is named
      assert.isUndefined(
        yield* taken((block) => [strange(B, calls, block), strange(C, calls, block)]),
      );
    }),
  );
});

describe("Tx.wait: a hash the node has never heard of", () => {
  /** How many heads the wait looked at: the node is asked for the transaction at each. */
  const looks = (node: Node) => node.count("eth_getTransactionByHash");

  it.effect("is not dropped at three heads: a wallet's own node may be alone to have it", () =>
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

  it.effect("is dropped at the first head it is still unknown at, two minutes into the wait", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => looks(node) === 1);
        yield* nextHead(node, () => looks(node) === 2);
        yield* nextHead(node, () => looks(node) === 3);
        // one second short of two minutes: the head that comes then changes nothing
        yield* TestClock.adjust("116 seconds");
        yield* nextHead(node, () => looks(node) === 4);
        assert.isUndefined(waiting.pollUnsafe());
        node.chain.mine();
        yield* TestClock.adjust("1 second");
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Dropped);
        assert.deepStrictEqual([error.transaction, error.replacedBy], [A, undefined]);
      }).pipe(node.provide);
    }),
  );

  it.effect("once heard of, is waited for as any transaction: two minutes drop nothing", () =>
    Effect.gen(function* () {
      const node = scriptedNode();
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Tx.wait(A));
        yield* until(() => looks(node) === 1);
        yield* nextHead(node, () => looks(node) === 2);
        // the node has it in its pool from here on, and is not asked for it again
        node.state.transactions.set(A, transaction(A, 5));
        yield* nextHead(node, () => node.count("eth_getTransactionCount") === 1);
        yield* TestClock.adjust("5 minutes");
        yield* nextHead(node, () => node.count("eth_getTransactionCount") === 2);
        assert.isUndefined(waiting.pollUnsafe());
        assert.strictEqual(looks(node), 3);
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
        yield* nextHead(node, () => waiting.pollUnsafe() !== undefined);
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Dropped);
        assert.strictEqual(error.transaction, A);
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
