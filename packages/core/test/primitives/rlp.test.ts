/** The encoding is tested on bytes, in `test/crypto/rlp.test.ts`. Here it is in hex, for a program. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import { fromRlp, toRlp } from "viem";
import { Hash, Hex, Rlp } from "../../src/index.ts";
import { nested } from "../harness/nested.ts";
import { Whole } from "../crypto/keys.ts";

const Item: Schema.Codec<Rlp.Item, unknown> = Schema.Union([
  Whole,
  Schema.Array(Schema.suspend(() => Item)),
]);

const zeros = (size: number) => Hex.padStart("0x", size);
const EMPTY_TREE = "0x56e81f171bcc55a6ff8345e692c0f86e5b48e01b996cadc001622fb5e363b421";

/** The header of the first block of Ethereum. */
const GENESIS: Rlp.Item = [
  zeros(32),
  "0x1dcc4de8dec75d7aab85b567b6ccd41ad312451b948a7413f0a142fd40d49347",
  zeros(20),
  "0xd7f8974fb5ac78d9ac099b9ad5018bedc2ce0a72dad1827a1709da30580f0544",
  EMPTY_TREE,
  EMPTY_TREE,
  zeros(256),
  Hex.trimStart(`0x${(0x400000000).toString(16)}`), // the difficulty
  "0x", // block 0
  "0x1388", // 5000 gas
  "0x",
  "0x",
  "0x11bbe8db4e347b4e8c937c1c8370e4b5ed33adb3db69cbdb7a38e1e50b1b82fa",
  zeros(32),
  "0x0000000000000042",
];

describe("Rlp", () => {
  it.effect("writes a block header, whose hash is that of the block", () =>
    Effect.gen(function* () {
      const header = yield* Rlp.encode(GENESIS);
      assert.strictEqual(
        yield* Hash.keccak256Hex(header),
        "0xd4e56740f876aef8c010b86a40d5f56745a118d0906a34e69aec8c0db1cb8fa3",
      );
      assert.deepStrictEqual(yield* Rlp.decode(header), GENESIS);
    }),
  );

  it.effect.prop("writes and reads what viem does", [Item], ([item]) =>
    Effect.gen(function* () {
      const rlp = yield* Rlp.encode(item);
      assert.strictEqual(rlp, toRlp(item as Hex.Hex));
      assert.deepStrictEqual(yield* Rlp.decode(rlp), fromRlp(rlp, "hex") as Rlp.Item);
      assert.deepStrictEqual(yield* Rlp.decode(rlp), item);
    }),
  );

  it.effect("says which item is no bytes", () =>
    Effect.gen(function* () {
      const cases: ReadonlyArray<readonly [item: unknown, says: string]> = [
        [
          "0x1",
          "The item is neither a list nor 0x-prefixed hex with two digits for each byte: 0x1",
        ],
        [["0x01", ["0x", "dog"]], "The item at [1][1] is neither"],
        [["0x01", 5], "The item at [1] is neither"],
        [[undefined], "The item at [0] is neither"],
      ];
      for (const [item, says] of cases) {
        const error = yield* Effect.flip(Rlp.encode(item as Rlp.Item));
        assert.strictEqual(error._tag, "RlpError");
        assert.include(error.message, says);
      }
    }),
  );

  it.effect("writes and reads 64 lists inside of each other, and no more", () =>
    Effect.gen(function* () {
      const deep = (levels: number) => Hex.fromBytes(nested(levels));
      const item = yield* Rlp.decode(deep(64));
      assert.strictEqual(yield* Rlp.encode(item), deep(64));
      for (const refused of [Rlp.encode([item]), Rlp.decode(deep(65))])
        assert.include(
          (yield* Effect.flip(refused)).message,
          "is a list 65 deep, and 64 is the most",
        );
      // a list that holds itself twice has 2^64 items at the limit: the first refusal ends it
      const twice: Array<Rlp.Item> = [];
      twice.push(twice, twice);
      assert.include((yield* Effect.flip(Rlp.encode(twice))).message, "65 deep");
    }),
  );

  it.effect("reads one item, whole, in the one way it is written", () =>
    Effect.gen(function* () {
      const cases = [
        ["0x", "no bytes"],
        ["0xc", "two digits for each byte, got 0xc"],
        ["dog", "got dog"],
        ["0x8101", "a single byte below 0x80 written with a length"],
        ["0xc0c0", "more follows"],
        ["0x83646f", "longer than the bytes that follow"],
      ] as const;
      for (const [rlp, says] of cases)
        assert.include((yield* Effect.flip(Rlp.decode(rlp as Hex.Hex))).message, says);
    }),
  );

  it("fails on what is no text and no list, and throws nothing", () => {
    for (const given of [undefined, null, 5, {}, Object.create(null), [Object.create(null)]])
      for (const read of [Rlp.encodeResult, Rlp.decodeResult] as ReadonlyArray<
        (given: never) => Result.Result<unknown, Rlp.Error>
      >) {
        const said = read(given as never);
        assert.strictEqual(Result.isFailure(said) && said.failure._tag, "RlpError");
      }
  });
});
