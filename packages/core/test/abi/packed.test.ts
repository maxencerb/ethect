import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import * as viem from "viem";
import { encodePacked } from "../../src/abi/codec/packed.ts";
import { Abi, type Address, Hash, type Hex } from "../../src/index.ts";
import { typeAndValue } from "./generated.ts";

const token = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2" as Address.Address;

/** Whether solc packs the type: no struct, and only the outermost array of any length. */
const taken = (type: string): boolean => {
  const [, base = "", lengths = ""] = /^([^[]*)(.*)$/.exec(type) ?? [];
  if (base === "tuple") return false;
  return (
    lengths === "" || (!["string", "bytes"].includes(base) && !lengths.slice(0, -2).includes("[]"))
  );
};

describe("Abi.encodePacked", () => {
  // what a contract compiled by solc 0.8.35 gives
  it.effect("gives the bytes of Solidity", () =>
    Effect.gen(function* () {
      const cases: ReadonlyArray<readonly [Effect.Effect<Hex.Hex, unknown>, string]> = [
        [
          Abi.encodePacked(
            [Abi.int16, Abi.bytes1, Abi.uint16, Abi.string],
            [-1, "0x42", 3, "Hello, world!"],
          ),
          "0xffff42000348656c6c6f2c20776f726c6421",
        ],
        [
          Abi.encodePacked(
            [Abi.address, Abi.uint256, Abi.bool, Abi.bool],
            [token, 100n, true, false],
          ),
          "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc200000000000000000000000000000000000000000000000000000000000000640100",
        ],
        [
          Abi.encodePacked(
            [Abi.int8, Abi.uint24, Abi.int48, Abi.uint56, Abi.int256, Abi.bytes],
            [-128, 1, -2, 3n, -1n, "0xc0ffee"],
          ),
          "0x80000001fffffffffffe00000000000003ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffc0ffee",
        ],
        [
          Abi.encodePacked([Abi.array(Abi.uint8)], [[1, 255]]),
          "0x000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000ff",
        ],
        [
          Abi.encodePacked([Abi.array(Abi.int8, 2)], [[-1, 2]]),
          "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff0000000000000000000000000000000000000000000000000000000000000002",
        ],
        [
          Abi.encodePacked(
            [Abi.array(Abi.address), Abi.array(Abi.bool, 2), Abi.array(Abi.bytes4), Abi.uint8],
            [[token], [true, false], ["0xa9059cbb"], 7],
          ),
          "0x000000000000000000000000c02aaa39b223fe8d0a0e5c4f27ead9083c756cc200000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000000a9059cbb0000000000000000000000000000000000000000000000000000000007",
        ],
        [
          Abi.encodePacked(
            [Abi.array(Abi.array(Abi.uint8, 2))],
            [
              [
                [1, 2],
                [3, 4],
              ],
            ],
          ),
          "0x0000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000030000000000000000000000000000000000000000000000000000000000000004",
        ],
        [
          Abi.encodePacked(
            [Abi.array(Abi.uint256), Abi.string, Abi.bytes, Abi.uint8],
            [[], "", "0x", 9],
          ),
          "0x09",
        ],
        [Abi.encodePacked([], []), "0x"],
      ];
      for (const [packed, expected] of cases) assert.strictEqual(yield* packed, expected);
    }),
  );

  it.prop(
    "gives the bytes of viem for what Solidity packs, and refuses the rest",
    [typeAndValue, typeAndValue],
    (generated) => {
      const packed = encodePacked(
        generated.map(({ type }) => type),
        generated.map(({ value }) => value),
      );
      const types = generated.map(({ parameter }) => parameter.type);
      if (types.every(taken)) {
        assert.strictEqual(
          Result.getOrThrow(packed),
          viem.encodePacked(
            types,
            generated.map(({ value }) => value),
          ),
        );
      } else {
        const error = Result.getOrThrow(Result.flip(packed)) as { readonly message: string };
        assert.include(error.message, "Solidity packs no");
      }
    },
    { arbitrary: { runs: 500 } },
  );

  it.effect("refuses what solc does not compile", () =>
    Effect.gen(function* () {
      for (const [type, value, name] of [
        [Abi.struct({ a: Abi.uint256 }), { a: 1n }, "(uint256)"],
        [Abi.array(Abi.tuple([Abi.uint256])), [[1n]], "(uint256)[]"],
        [Abi.array(Abi.string), ["a"], "string[]"],
        [Abi.array(Abi.bytes, 1), ["0x"], "bytes[1]"],
        [Abi.array(Abi.array(Abi.uint8)), [[1]], "uint8[][]"],
      ] as const) {
        const error = yield* Effect.flip(Abi.encodePacked([type as Abi.Type<unknown>], [value]));
        assert.strictEqual(error._tag, "AbiError");
        assert.include(error.message, `Solidity packs no ${name}:`);
      }
    }),
  );

  it.effect("checks each value against its type, as encode does", () =>
    Effect.gen(function* () {
      const large = yield* Effect.flip(Abi.encodePacked([Abi.bool, Abi.uint8], [true, 256]));
      assert.include(large.message, "does not fit in uint8");
      const missing = yield* Effect.flip(
        Abi.encodePacked([Abi.bool, Abi.uint8], [true] as unknown as [boolean, number]),
      );
      assert.strictEqual(missing._tag, "AbiError");
    }),
  );

  it.effect("hashes a leaf of a Merkle tree, and packs two pairs of texts alike", () =>
    Effect.gen(function* () {
      const leaf = yield* Abi.encodePacked([Abi.address, Abi.uint256], [token, 100n]);
      assert.strictEqual(
        yield* Hash.keccak256Hex(leaf),
        viem.keccak256(viem.encodePacked(["address", "uint256"], [token, 100n])),
      );
      const texts = [Abi.string, Abi.string] as const;
      assert.strictEqual(
        yield* Abi.encodePacked(texts, ["a", "bc"]),
        yield* Abi.encodePacked(texts, ["ab", "c"]),
      );
    }),
  );
});
