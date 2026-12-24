import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { Transaction, TransactionPool } from "../../src/rpc.ts";

// Fields every transaction has, mined, and the ones each type adds.
const base = {
  hash: `0x${"11".repeat(32)}`,
  from: `0x${"22".repeat(20)}`,
  to: `0x${"33".repeat(20)}`,
  nonce: "0x1",
  gas: "0x5208",
  value: "0xde0b6b3a7640000",
  input: "0xa9059cbb",
  blockHash: `0x${"44".repeat(32)}`,
  blockNumber: "0x10",
  transactionIndex: "0x0",
  r: "0x1",
  s: "0x2",
  v: "0x0",
};
const envelope = { chainId: "0x1", yParity: "0x0", accessList: [] };
const fees = { maxFeePerGas: "0x3b9aca00", maxPriorityFeePerGas: "0x1" };

const wire = {
  legacy: { ...base, type: "0x0", gasPrice: "0x3b9aca00", chainId: "0x1" },
  eip2930: { ...base, ...envelope, type: "0x1", gasPrice: "0x3b9aca00" },
  eip1559: { ...base, ...envelope, ...fees, type: "0x2" },
  eip4844: {
    ...base,
    ...envelope,
    ...fees,
    type: "0x3",
    maxFeePerBlobGas: "0x1",
    blobVersionedHashes: [`0x01${"55".repeat(31)}`],
  },
  eip7702: {
    ...base,
    ...envelope,
    ...fees,
    type: "0x4",
    authorizationList: [
      {
        chainId: "0x1",
        address: `0x${"66".repeat(20)}`,
        nonce: "0x0",
        yParity: "0x1",
        r: "0x3",
        s: "0x4",
      },
    ],
  },
} as const;

const members = {
  legacy: Transaction.legacySchema,
  eip2930: Transaction.eip2930Schema,
  eip1559: Transaction.eip1559Schema,
  eip4844: Transaction.eip4844Schema,
  eip7702: Transaction.eip7702Schema,
} as const;

// The union as it was before it led with a copy of each type: its six in turn.
const inOrder = Schema.Union([
  Transaction.legacySchema,
  Transaction.eip2930Schema,
  Transaction.eip1559Schema,
  Transaction.eip4844Schema,
  Transaction.eip7702Schema,
  Transaction.unknownSchema,
]);

const decode = Schema.decodeUnknownEffect(Transaction.schema);

describe("Transaction.schema", () => {
  it.effect.each(Object.keys(wire) as Array<keyof typeof wire>)(
    "reads an %s transaction as its member alone does, key for key",
    (type) =>
      Effect.gen(function* () {
        const read = yield* decode(wire[type]);
        const alone = yield* Schema.decodeUnknownEffect(members[type])(wire[type]);
        assert.strictEqual(read.type, type);
        assert.deepStrictEqual(read, alone);
        assert.deepStrictEqual(Object.keys(read), Object.keys(alone));
        assert.deepStrictEqual(yield* Schema.encodeEffect(Transaction.schema)(read), wire[type]);
      }),
  );

  it.effect("reads a nonce no number holds exactly as the nearest one", () =>
    Effect.gen(function* () {
      // anyone can leave such a transaction in the pool of a node, where it is never mined
      const stuck = { ...wire.eip1559, nonce: "0x1000000000000001" };
      assert.strictEqual((yield* decode(stuck)).nonce, 2 ** 60);
      assert.strictEqual((yield* decode({ ...stuck, nonce: "0xffffffffffffffff" })).nonce, 2 ** 64);
      const pool = yield* Schema.decodeUnknownEffect(TransactionPool.schema)({
        pending: { [base.from]: { "1": wire.eip1559 } },
        queued: { [base.from]: { "1152921504606846977": stuck } },
      });
      const [waiting] = Object.values(pool.queued);
      assert.deepStrictEqual(Object.keys(waiting ?? {}), ["1152921504606846977"]);

      const encode = Schema.encodeUnknownEffect(Transaction.schema);
      const read = yield* decode(wire.eip1559);
      for (const nonce of [1.5, -1, Number.NaN, 1n]) yield* Effect.flip(encode({ ...read, nonce }));
    }),
  );

  it.effect("reads a type written with padding, as the union in order did", () =>
    Effect.gen(function* () {
      const padded = { ...wire.eip1559, type: "0x02" };
      const read = yield* decode(padded);
      assert.strictEqual(read.type, "eip1559");
      assert.deepStrictEqual(read, yield* Schema.decodeUnknownEffect(inOrder)(padded));
      assert.deepStrictEqual(Object.keys(read), Object.keys(yield* decode(wire.eip1559)));
    }),
  );

  it.effect("reads a transaction with no type as legacy", () =>
    Effect.gen(function* () {
      const { type: _, ...untyped } = wire.legacy;
      const read = yield* decode(untyped);
      assert.strictEqual(read.type, "legacy");
      assert.deepStrictEqual(read, yield* decode(wire.legacy));
    }),
  );

  it.effect("reads a type it has no name for as an unknown transaction", () =>
    Effect.gen(function* () {
      const deposit = { ...base, type: "0x7e", sourceHash: `0x${"77".repeat(32)}` };
      const read = yield* decode(deposit);
      assert.strictEqual(read.type, "0x7e");
      assert.deepStrictEqual(
        read,
        yield* Schema.decodeUnknownEffect(Transaction.unknownSchema)(deposit),
      );
    }),
  );

  it.effect("a nonce that no number holds is absent, and only for a type it has no name for", () =>
    Effect.gen(function* () {
      const strange = { ...base, type: "0x6" };
      // the greatest a number holds is one, the next is none
      assert.strictEqual(
        (yield* decode({ ...strange, nonce: "0x1fffffffffffff" })).nonce,
        Number.MAX_SAFE_INTEGER,
      );
      for (const nonce of ["0x20000000000000", "0xffffffffffffffff"]) {
        assert.notProperty(yield* decode({ ...strange, nonce }), "nonce");
        yield* Effect.flip(decode({ ...wire.eip1559, nonce }));
      }
      // what is no quantity is the node's mistake, whatever the type
      yield* Effect.flip(decode({ ...strange, nonce: "one" }));
    }),
  );

  it.effect(
    "reads what a type it has no name for leaves out as absent, and only for such a type",
    () =>
      Effect.gen(function* () {
        const optional = ["to", "nonce", "gas", "value", "input", "r", "s"] as const;
        const strange = { ...base, type: "0x7d" };
        for (const key of optional) {
          const { [key]: _, ...left } = strange;
          const read = yield* decode(left);
          assert.notProperty(read, key);
          assert.notProperty(yield* Schema.encodeEffect(Transaction.schema)(read), key);
          // a type with a name says it, or the node is wrong
          yield* Effect.flip(decode({ ...left, ...envelope, ...fees, type: "0x2" }));
        }
        // a node that writes `null` says nothing, but for `to`: a contract may be created
        const nothing = Object.fromEntries(optional.map((key) => [key, null]));
        const read = yield* decode({ ...strange, ...nothing });
        assert.isNull(read.to);
        for (const key of optional.slice(1)) assert.notProperty(read, key);
        // what names a transaction and its place is asked of every type
        for (const key of [
          "hash",
          "from",
          "blockHash",
          "blockNumber",
          "transactionIndex",
        ] as const) {
          const { [key]: _, ...left } = strange;
          yield* Effect.flip(decode(left));
        }
      }),
  );

  it.effect(
    "tells a malformed transaction of a known type what its copy says, then what the six say",
    () =>
      Effect.gen(function* () {
        const malformed = { ...wire.eip1559, gas: "0xzz" };
        const error = yield* Effect.flip(decode(malformed));
        const before = yield* Effect.flip(Schema.decodeUnknownEffect(inOrder)(malformed));
        assert.strictEqual(
          error.message,
          `Expected a hex quantity\n  at ["gas"]\n${before.message}`,
        );
      }),
  );

  it.effect("tells a value that is no object what it told it before", () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* Effect.flip(decode("0x02"))).message, "Expected object");
      assert.strictEqual(
        (yield* Effect.flip(decode(null))).message,
        (yield* Effect.flip(Schema.decodeUnknownEffect(inOrder)(null))).message,
      );
    }),
  );
});
