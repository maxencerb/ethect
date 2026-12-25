/**
 * Two copies of this package in one program: an app has one version, and a library it installs has
 * another. What one of them makes is given to the other, whose classes are not the same.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { vi } from "vite-plus/test";
import * as Mine from "../src/index.ts";

vi.resetModules();
const Theirs = (await import("../src/index.ts")) as typeof Mine;

const token = `0x${"70".repeat(20)}` as Mine.Address.Address;
const bob = `0x${"b0".repeat(20)}` as Mine.Address.Address;

describe("a contract of a second copy of the package", () => {
  it("is of another copy", () => {
    assert.notStrictEqual(Theirs.Tx.Lost, Mine.Tx.Lost);
  });

  for (const [name, to, amount] of [
    ["an address that is none", "0xnope", 1n],
    ["an address that is missing", undefined, 1n],
    ["an amount below zero", bob, -1n],
    ["an amount that does not fit", bob, 2n ** 256n],
    ["an amount that is a string", bob, "1"],
  ] as const) {
    it.effect(`refuses ${name}, and encodes no zero in its place`, () =>
      Effect.gen(function* () {
        const failures = yield* Effect.forEach([Mine, Theirs], ({ Erc20 }) =>
          Effect.flip(Mine.Call.encode(Erc20(token).transfer(to as never, amount as never))),
        );
        assert.strictEqual(failures[1]!._tag, "AbiError");
        assert.strictEqual(failures[1]!.message, failures[0]!.message);
      }),
    );
  }

  it.effect("says where a value is refused in a struct and in an array", () =>
    Effect.gen(function* () {
      const failures = yield* Effect.forEach([Mine, Theirs], ({ Abi }) => {
        const Order = Abi.struct({ maker: Abi.address, amounts: Abi.array(Abi.uint256) });
        return Effect.flip(Mine.Abi.encode(Abi.array(Order), [{ maker: bob, amounts: [1n, -1n] }]));
      });
      assert.include(failures[0]!.message, "amounts");
      assert.strictEqual(failures[1]!.message, failures[0]!.message);
    }),
  );

  it.effect("fails with the error of a type of your own", () =>
    Effect.gen(function* () {
      const { Abi } = Theirs;
      const Even = Abi.uint256.pipe(
        Abi.mapOrFail({
          decode: (value) => Result.succeed(value),
          encode: (value: bigint) =>
            value % 2n === 0n ? Result.succeed(value) : Result.fail("odd" as const),
        }),
      );
      assert.strictEqual(yield* Effect.flip(Mine.Abi.encode(Even, 1n)), "odd");
      assert.strictEqual(yield* Mine.Abi.encode(Even, 2n), yield* Abi.encode(Even, 2n));
    }),
  );
});
