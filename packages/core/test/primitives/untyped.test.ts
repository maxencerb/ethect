import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { Abi, Address, Amount, Hash, Hex, Transaction } from "../../src/index.ts";

// What `JSON.parse` and a form of plain JavaScript give where a text is expected.
const values = [undefined, null, 1.5, 0n, true, {}, ["0x"], Object.create(null), Symbol("s")];

// Those that have no text either: `String` throws on them.
const textless = [Object.create(null), JSON.parse('{"toString":1,"valueOf":1}')] as Array<never>;

const readers: Record<string, (value: never) => Effect.Effect<unknown, { message: string }>> = {
  "Address.make": Address.make,
  "Hash.make": Hash.make,
  "Hash.keccak256Hex": Hash.keccak256Hex,
  "Hex.toBytes": Hex.toBytes,
  "Hex.toUtf8": Hex.toUtf8,
  "Hex.toBigInt": Hex.toBigInt,
  "Amount.parse": (value) => Amount.parse(value, 6),
  "Abi.decode": (value) => Abi.decode(Abi.uint256, value),
};

describe("what is no text", () => {
  it.effect.each(Object.keys(readers))("%s fails, and throws nothing", (name) =>
    Effect.gen(function* () {
      for (const value of values) {
        const read = yield* Effect.result(readers[name]!(value as never));
        assert.isTrue(Result.isFailure(read), typeof value);
        assert.include(Result.getOrThrow(Result.flip(read)).message, `of type ${typeof value}`);
      }
    }),
  );

  it.effect("a number, a size or a nonce that is none is refused, whatever it is", () =>
    Effect.gen(function* () {
      for (const value of [...values.filter((value) => typeof value !== "bigint"), ...textless]) {
        const number = yield* Effect.flip(Hex.fromBigInt(value as never));
        assert.strictEqual(number.reason._tag, "OutOfRange");
        assert.include(number.message, `of type ${typeof value}`);
        const nonce = value as never;
        const created = yield* Effect.flip(Address.fromCreate({ from: Address.zero, nonce }));
        assert.strictEqual(created.reason._tag, "Nonce");
        if (value === undefined) continue; // no size is right
        const size = yield* Effect.flip(Hex.fromBigInt(1n, { size: value as never }));
        assert.strictEqual(size.reason._tag, "OutOfRange");
      }
    }),
  );

  it("a field of a transaction that has no text is refused", () => {
    const fields = { type: "eip1559", chainId: 1, nonce: 0, gas: 21_000n, to: undefined } as const;
    const fees = { maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, data: "0x" } as const;
    for (const value of textless) {
      const written = Transaction.serializeResult({ ...fields, ...fees, value });
      const { message } = Result.getOrThrow(Result.flip(written));
      assert.include(message, "value is not an unsigned integer its field can hold: a value of");
    }
  });

  it("units that are no bigint are written NaN, as decimals that are none are", () => {
    for (const value of [...values.filter((value) => typeof value !== "bigint"), 1e21]) {
      assert.strictEqual<string>(Amount.format(value as never, 6), "NaN");
    }
  });
});
