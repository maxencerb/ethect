import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { Abi, Address, Amount, Hash, Hex } from "../../src/index.ts";

// What `JSON.parse` and a form of plain JavaScript give where a text is expected.
const values = [undefined, null, 1.5, 0n, true, {}, ["0x"], Object.create(null), Symbol("s")];

const readers: Record<string, (value: never) => Effect.Effect<unknown, { message: string }>> = {
  "Address.make": Address.make,
  "Hash.make": Hash.make,
  "Hash.keccak256Hex": Hash.keccak256Hex,
  "Hex.toBytes": Hex.toBytes,
  "Hex.toUtf8": Hex.toUtf8,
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

  it("units that are no bigint are written NaN, as decimals that are none are", () => {
    for (const value of [...values.filter((value) => typeof value !== "bigint"), 1e21]) {
      assert.strictEqual<string>(Amount.format(value as never, 6), "NaN");
    }
  });
});
