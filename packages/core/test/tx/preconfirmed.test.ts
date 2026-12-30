import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { type Address, type Hash, Transport, Tx } from "../../src/index.ts";
import { scripted } from "./kit.ts";

const hashOf = (byte: number) => `0x${byte.toString(16).repeat(32)}` as Hash.Hash;
const A = hashOf(0xaa);
const B = hashOf(0xbb);
const EARLY = hashOf(0xe1);
const me = `0x${"a1".repeat(20)}` as Address.Address;
const sent = (...hashes: ReadonlyArray<Hash.Hash>): Tx.Transactions => ({
  _tag: "Transactions",
  hashes,
  from: me,
  chainId: 1,
});
const handle: Tx.Handle = { _tag: "Handle", kind: "eip5792", id: "0x7", from: me, chainId: 1 };

const logAt = (index: number, transactionHash: Hash.Hash) => ({
  address: me,
  topics: [],
  data: "0x",
  blockHash: EARLY,
  blockNumber: "0x65",
  transactionHash,
  transactionIndex: "0x0",
  logIndex: `0x${index.toString(16)}`,
  removed: false,
});

const receipt = (transactionHash: Hash.Hash, status = "0x1", logs = 1) => ({
  type: "0x2",
  status,
  transactionHash,
  transactionIndex: "0x0",
  blockHash: EARLY,
  blockNumber: "0x65",
  from: me,
  to: me,
  cumulativeGasUsed: "0x5208",
  gasUsed: "0x5208",
  effectiveGasPrice: "0x1",
  logs: Array.from({ length: logs }, (_, index) => logAt(index, transactionHash)),
  logsBloom: "0x",
});

/** A node that has the receipts a test gives it, and is asked nothing else than its chain. */
const node = () => {
  const receipts = new Map<Hash.Hash, unknown>();
  const asked: Array<string> = [];
  const layer = Layer.succeed(Transport.Transport)(
    Transport.Transport.of({
      request: (method, params) =>
        Effect.sync(() => {
          if (method === "eth_chainId") return "0x1";
          assert.strictEqual(method, "eth_getTransactionReceipt");
          const [hash] = params as readonly [Hash.Hash];
          asked.push(hash);
          return receipts.get(hash) ?? null;
        }),
    }),
  );
  return { receipts, asked, provide: Effect.provide(layer) };
};

/** Lets what is running go as far as it can: nothing more is asked before the clock moves. */
const settle = Effect.repeat(Effect.yieldNow, { times: 25 });
const later = (by: Parameters<typeof TestClock.adjust>[0]) =>
  Effect.andThen(TestClock.adjust(by), settle);

describe("Tx.preconfirmed", { concurrent: true }, () => {
  it.effect("gives what the node shows of a block being built, with no block hash anywhere", () =>
    Effect.gen(function* () {
      const { receipts, asked, provide } = node();
      const looking = yield* Effect.forkChild(provide(Tx.preconfirmed(A)));
      yield* settle;
      yield* later("200 millis");
      assert.deepStrictEqual(asked, [A, A]);
      // the pause is whole: nothing is asked before it is over
      yield* later("199 millis");
      assert.lengthOf(asked, 2);
      receipts.set(A, receipt(A));
      yield* later("1 millis");
      const { logs, ...early } = yield* Fiber.join(looking);
      assert.deepStrictEqual(early, {
        transactionHash: A,
        blockNumber: 101n,
        status: "success",
        gasUsed: 21_000n,
      });
      assert.lengthOf(logs, 1);
      assert.isNull(logs[0]!.blockHash);
    }),
  );

  it.effect("a revert is a value", () =>
    Effect.gen(function* () {
      const { receipts, provide } = node();
      receipts.set(A, receipt(A, "0x0"));
      assert.strictEqual((yield* provide(Tx.preconfirmed(A))).status, "reverted");
    }),
  );

  it.effect("of what was submitted: in its order, and none is asked for once it is there", () =>
    Effect.gen(function* () {
      const { receipts, asked, provide } = node();
      receipts.set(B, receipt(B));
      const looking = yield* Effect.forkChild(provide(Tx.preconfirmed(sent(A, B))));
      yield* settle;
      yield* later("200 millis");
      receipts.set(A, receipt(A));
      yield* later("200 millis");
      const early = yield* Fiber.join(looking);
      assert.deepStrictEqual(
        early.map(({ transactionHash }) => transactionHash),
        [A, B],
      );
      assert.deepStrictEqual(asked, [A, B, A, A]);
    }),
  );

  it.effect("`every` is the pause, and one that is none is refused before anything is asked", () =>
    Effect.gen(function* () {
      const { asked, provide } = node();
      for (const every of ["soon" as never, 0, Number.NaN]) {
        const error = yield* Effect.flip(provide(Tx.preconfirmed(A, { every })));
        assert.instanceOf(error, Tx.Unsupported);
        assert.strictEqual(error.reason._tag, "InvalidOption");
      }
      assert.isEmpty(asked);
      const looking = yield* Effect.forkChild(
        provide(Tx.preconfirmed(A, { every: "1 second" })).pipe(Effect.timeoutOption("3 seconds")),
      );
      yield* settle;
      for (const _ of [1, 2, 3]) yield* later("1 second");
      assert.strictEqual((yield* Fiber.join(looking))._tag, "None");
      assert.isAtMost(asked.length, 4);
    }),
  );

  it.effect("on another chain than the transport: nothing is looked for", () =>
    Effect.gen(function* () {
      const { asked, provide } = node();
      const elsewhere = { ...sent(A), chainId: 10 };
      const error = yield* Effect.flip(provide(Tx.preconfirmed(elsewhere)));
      assert.strictEqual(error._tag, "TransportUnknownChain");
      assert.isEmpty(asked);
    }),
  );
});

describe("Tx.preconfirmed of a handle", { concurrent: true }, () => {
  it.effect("is read by the hashes the wallet named, and the wallet is not asked", () =>
    Effect.gen(function* () {
      const { receipts, provide } = node();
      receipts.set(A, receipt(A));
      const [early] = yield* Tx.preconfirmed({ ...handle, hashes: [A] }).pipe(
        provide,
        scripted({}).provide,
      );
      assert.strictEqual(early!.transactionHash, A);
    }),
  );

  it.effect("asks its signer until it names them, and believes it over the receipt", () =>
    Effect.gen(function* () {
      const { receipts, asked, provide } = node();
      // the bundle is a success, and the operation in it is none
      receipts.set(A, receipt(A, "0x1", 4));
      let now: Tx.Handle.Status = { _tag: "Pending" };
      const signer = scripted({ status: () => Effect.sync(() => now) });
      const looking = yield* Effect.forkChild(
        Tx.preconfirmed(handle).pipe(provide, signer.provide),
      );
      yield* settle;
      yield* later("200 millis");
      assert.isEmpty(asked);
      now = { _tag: "Reverted", hashes: [A], logs: { from: 1, to: 3 } };
      yield* later("200 millis");
      const [early] = yield* Fiber.join(looking);
      assert.strictEqual(early!.status, "reverted");
      assert.deepStrictEqual(
        early!.logs.map(({ logIndex }) => logIndex),
        [1, 2],
      );
    }),
  );

  it.effect("a receipt of another transaction is none: it is asked for again", () =>
    Effect.gen(function* () {
      const { receipts, asked, provide } = node();
      receipts.set(A, receipt(B));
      const looking = yield* Effect.forkChild(Tx.preconfirmed(A).pipe(provide));
      yield* settle;
      yield* later("200 millis");
      assert.deepStrictEqual(asked, [A, A]);
      receipts.set(A, receipt(A));
      yield* later("200 millis");
      assert.strictEqual((yield* Fiber.join(looking)).transactionHash, A);
    }),
  );
});
