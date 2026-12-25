import { assert, describe, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";
import { FrameTx } from "../../src/experimental.ts";
import { type Hash, type Hex, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { ok } from "../crypto/keys.ts";
import * as MockChain from "../harness/mockChain.ts";
import ethrex from "./fixtures/ethrex.json" with { type: "json" };
import geth from "./fixtures/geth.json" with { type: "json" };
import reth from "./fixtures/reth.json" with { type: "json" };

interface Recorded {
  readonly raw: string;
  readonly transaction: object;
  readonly receipt: object;
}

/** What each client gave of one transaction it mined: three batches, one of which failed. */
const clients: Record<string, Recorded> = { geth, reth, ethrex };

const hash = `0x${"ab".repeat(32)}` as Hash.Hash;
const chain = MockChain.make();

/** A node that has this transaction, and this receipt of it. */
const knows = (transaction: object | null, receipt: object | null) =>
  Effect.provideService(
    Transport.Transport,
    Transport.Transport.of({
      request: (method, params) =>
        Effect.sync(() => {
          if (method === "eth_getTransactionByHash") return transaction;
          if (method === "eth_getTransactionReceipt") return receipt;
          const block = chain.answer(method, params as ReadonlyArray<unknown>) as object;
          return { ...block, transactions: [transaction] };
        }),
    }),
  );

describe.each(Object.entries(clients))("what %s gives", (_, { raw, transaction, receipt }) => {
  it.effect("of a transaction is the one that was sent, to the byte", () =>
    Effect.gen(function* () {
      const found = yield* FrameTx.get(hash);
      assert.deepStrictEqual(found, Option.some(ok(FrameTx.parseResult(raw as Hex.Hex))));
      assert.strictEqual(yield* FrameTx.serialize(Option.getOrThrow(found)), raw);
    }).pipe(knows(transaction, receipt)),
  );

  it.effect("of its receipt says what became of each frame, at the place it was written at", () =>
    Effect.gen(function* () {
      const { frames } = Option.getOrThrow(yield* FrameTx.get(hash));
      const read = Option.getOrThrow(yield* FrameTx.receipt(hash));
      assert.strictEqual(read.status, "reverted");
      assert.strictEqual(read.payer, read.from);
      assert.deepStrictEqual(
        read.proofs.map(({ outcome, gasUsed }) => [outcome, gasUsed.execution]),
        [["succeeded", 3_100n]],
      );
      assert.deepStrictEqual(
        read.frames.map(({ outcome }, index) => [frames[index]!.mode, outcome]),
        [
          ["verify", "succeeded"],
          ["verify", "succeeded"],
          // the batch: the node gives the first one the status of a success
          ["sender", "rolledBack"],
          ["sender", "failed"],
          ["sender", "skipped"],
          ["sender", "succeeded"],
          ["default", "succeeded"],
        ],
      );
      assert.strictEqual(read.frames[5]!.logs.length, 1);
    }).pipe(knows(transaction, receipt)),
  );
});

describe("what a node does not have, or has of another type", () => {
  it.effect("one of this type in another shape says so", () =>
    Effect.gen(function* () {
      const { maxFee, ...rest } = geth.transaction as Record<string, unknown>;
      const later = { ...rest, maxCost: maxFee };
      const failure = <A, E>(read: Effect.Effect<A, E, Transport.Transport>) =>
        read.pipe(knows(later, geth.receipt), Effect.flip);
      for (const error of [
        yield* failure(FrameTx.get(hash)),
        yield* failure(FrameTx.receipt(hash)),
      ]) {
        assert.instanceOf(error, FrameTx.Invalid);
        assert.include(error.message, "is a frame transaction, and the node writes it in a shape");
        assert.notInclude(error.message, "is no frame transaction");
      }
    }),
  );

  it.effect("is none", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* FrameTx.get(hash).pipe(knows(null, null)), Option.none());
      assert.deepStrictEqual(yield* FrameTx.receipt(hash).pipe(knows(null, null)), Option.none());
      // in the pool, and in no block
      assert.deepStrictEqual(
        yield* FrameTx.receipt(hash).pipe(knows(geth.transaction, null)),
        Option.none(),
      );
    }),
  );

  it.effect("fails, with the type it is of", () =>
    Effect.gen(function* () {
      const other = { type: "0x2", hash };
      for (const error of [
        yield* Effect.flip(FrameTx.get(hash).pipe(knows(other, other))),
        yield* Effect.flip(FrameTx.receipt(hash).pipe(knows(other, other))),
      ]) {
        assert.instanceOf(error, FrameTx.Invalid);
        assert.include(error.message, "of type 0x2");
      }
    }),
  );

  it.effect("fails when the receipts are not one a frame", () =>
    Effect.gen(function* () {
      const cut = { ...geth.receipt, frameReceipts: geth.receipt.frameReceipts.slice(1) };
      const error = yield* Effect.flip(FrameTx.receipt(hash).pipe(knows(geth.transaction, cut)));
      assert.instanceOf(error, FrameTx.Invalid);
      assert.include(error.message, "7 receipts");
    }),
  );
});

// A block holds whatever its chain allows, and one transaction that is not read is a block an
// indexer never gets past. Each of these is allowed by the text and unused, or is of a later one.
describe("what nobody uses yet is read", () => {
  const frame = geth.transaction.frames[3]!;
  const word = `0x${"f".repeat(64)}`;
  const u64 = `0x${"f".repeat(16)}`;
  const u256 = 2n ** 256n - 1n;

  const read = (other: object, receipt: object = geth.receipt) =>
    Effect.all({
      transaction: FrameTx.get(hash),
      receipt: FrameTx.receipt(hash),
      // the block is read by its own schema, which has no name for the type
      block: Eth.getBlockByNumber("latest", true),
    }).pipe(
      Effect.map(({ transaction, receipt, block }) => ({
        transaction: Option.getOrThrow(transaction),
        receipt: Option.getOrThrow(receipt),
        inBlock: block!.transactions[0]!,
      })),
      knows({ ...geth.transaction, ...other }, receipt),
    );

  /** One frame in place of them all, and one receipt for it. */
  const alone = (other: object, receipt: object = {}) =>
    read(
      { frames: [{ ...frame, flags: "0x0", ...other }] },
      { ...geth.receipt, frameReceipts: [{ ...geth.receipt.frameReceipts[0], ...receipt }] },
    );

  it.effect("the greatest nonce key, which the text keeps a place for", () =>
    Effect.gen(function* () {
      const { transaction, receipt } = yield* read({ nonceKeys: [word, "0x0"] });
      assert.deepStrictEqual(transaction.nonceKeys, [u256, 0n]);
      assert.strictEqual(receipt.frames.length, 7);
      // read, and not to be sent
      assert.isTrue(Result.isFailure(FrameTx.checkResult(transaction)));
    }),
  );

  it.effect("the greatest fees", () =>
    Effect.gen(function* () {
      const { transaction } = yield* read({ maxFee: word, maxPriorityFeePerGas: word });
      assert.deepStrictEqual([transaction.maxFee, transaction.maxPriorityFeePerGas], [u256, u256]);
    }),
  );

  it.effect("no frame at all", () =>
    Effect.gen(function* () {
      const { transaction, receipt } = yield* read(
        { frames: [] },
        { ...geth.receipt, frameReceipts: [] },
      );
      assert.deepStrictEqual([transaction.proofs, transaction.frames], [[], []]);
      assert.deepStrictEqual([receipt.proofs, receipt.frames], [[], []]);
    }),
  );

  it.effect("a mode and flags that do not exist yet, as their numbers", () =>
    Effect.gen(function* () {
      const { transaction, receipt } = yield* alone({ mode: "0x4", flags: "0x8c" });
      const [only] = transaction.frames;
      assert.deepInclude(only, { mode: "0x4", atomic: true, approves: "nothing", flags: 0x88n });
      assert.strictEqual(receipt.frames[0]!.outcome, "succeeded");
      assert.strictEqual((yield* alone({ mode: word })).transaction.frames[0]!.mode, word);
    }),
  );

  it.effect("the greatest value and limits, and no target", () =>
    Effect.gen(function* () {
      const { transaction } = yield* alone({
        target: null,
        value: word,
        executionGas: u64,
        stateGas: u64,
      });
      const [only] = transaction.frames;
      assert.deepInclude(only, {
        value: u256,
        gas: { execution: 2n ** 64n - 1n, state: 2n ** 64n - 1n },
      });
      assert.notProperty(only, "target");
    }),
  );

  it.effect("a status that does not exist yet, as its number, and the most gas used", () =>
    Effect.gen(function* () {
      const { receipt } = yield* alone(
        {},
        { status: "0x3", executionGasUsed: word, stateGasUsed: word },
      );
      assert.deepInclude(receipt.frames[0], {
        outcome: "0x3",
        gasUsed: { execution: u256, state: u256 },
      });
    }),
  );

  it.effect("the last nonce an account can have, and the one of a key that is used once", () =>
    Effect.gen(function* () {
      const last = yield* read({ nonce: "0xfffffffffffffffe" });
      assert.strictEqual(last.transaction.nonce, 2n ** 64n - 2n);
      const once = yield* read({ nonce: u64, nonceKeys: [word] });
      assert.strictEqual(once.transaction.nonce, 2n ** 64n - 1n);
      // a block gives a nonce as a number: the nearest one
      assert.strictEqual(once.inBlock.nonce, 2 ** 64);
      assert.isTrue(Result.isFailure(FrameTx.checkResult(once.transaction)));
    }),
  );
});
