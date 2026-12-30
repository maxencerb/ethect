import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { decodeAbiParameters, parseAbiParameters } from "viem";
import { Abi, Hex } from "../../src/index.ts";
import { decodeParameters } from "../../src/abi/codec/parameters.ts";
import { left, words } from "./words.ts";

/** The message decoding fails with. */
const refused = (type: Abi.Type<any>, data: Hex.Hex) =>
  Effect.map(Effect.flip(Abi.decode(type, data)), (failure) => {
    assert.strictEqual(failure._tag, "AbiError");
    return failure.message;
  });

const ff = "ff".repeat(32);

// Decoding is as strict as Solidity's own decoder: one case for each rule.
describe("malformed data", () => {
  it.effect("an offset that leads outside the data", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* refused(Abi.string, words("40")),
        "Cannot decode string: The offset at byte 0 leads outside the data: 64",
      );
      // in the data, but what it points at is not
      assert.strictEqual(
        yield* refused(Abi.string, words("20")),
        "Cannot decode string: The data ends at byte 32: nothing to read up to byte 64",
      );
      assert.include(
        yield* refused(Abi.array(Abi.string), words("20", "1", ff)),
        "The offset at byte 64",
      );
    }),
  );

  it.effect("a length that leads outside the data", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* refused(Abi.bytes, words("20", "21", left("aa"))),
        "Cannot decode bytes: The data ends at byte 96: nothing to read up to byte 97",
      );
      assert.strictEqual(
        yield* refused(Abi.array(Abi.uint256), words("20", "3", "1", "2")),
        "Cannot decode uint256[]: The data ends at byte 128: no 3 items up to byte 160",
      );
      assert.include(
        yield* refused(Abi.array(Abi.uint8), words("20", ff)),
        "The length at byte 32",
      );
    }),
  );

  it.effect("data that ends before the value does", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* refused(Abi.uint256, "0x"),
        "Cannot decode uint256: The data ends at byte 0: nothing to read up to byte 32",
      );
      assert.include(yield* refused(Abi.tuple([Abi.bool, Abi.bool]), words("1")), "up to byte 64");
      assert.include(yield* refused(Abi.array(Abi.address, 3), words("1", "2")), "no 3 items");
    }),
  );

  it.effect("a bool that is neither 0 nor 1", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* refused(Abi.bool, words("2")),
        `Cannot decode bool: The word at byte 0 is not bool: ${words("2")}`,
      );
      assert.include(yield* refused(Abi.bool, words(left("01"))), "is not bool");
      assert.isTrue(yield* Abi.decode(Abi.bool, words("1")));
      assert.isFalse(yield* Abi.decode(Abi.bool, words("0")));
    }),
  );

  it.effect("an address with bits above its 20 bytes", () =>
    Effect.gen(function* () {
      const address = "c02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
      assert.include(yield* refused(Abi.address, words(`01${address}`)), "is not address");
      assert.strictEqual<string>(yield* Abi.decode(Abi.address, words(address)), `0x${address}`);
    }),
  );

  it.effect("an unsigned integer with bits above its size", () =>
    Effect.gen(function* () {
      assert.include(yield* refused(Abi.uint8, words("100")), "is not uint8");
      assert.include(yield* refused(Abi.uint48, words("1000000000000")), "is not uint48");
      assert.include(yield* refused(Abi.uint248, words(ff)), "is not uint248");
      assert.strictEqual(yield* Abi.decode(Abi.uint8, words("ff")), 255);
      assert.strictEqual(yield* Abi.decode(Abi.uint256, words(ff)), 2n ** 256n - 1n);
    }),
  );

  it.effect("a signed integer whose sign is not carried to the left", () =>
    Effect.gen(function* () {
      // 128 does not fit an int8, and -128 is written with ones all the way
      assert.include(yield* refused(Abi.int8, words("80")), "is not int8");
      assert.include(yield* refused(Abi.int8, words("ff7f")), "is not int8");
      assert.include(yield* refused(Abi.int128, words(`1${"0".repeat(32)}`)), "is not int128");
      // the first of the 32 bytes alone is another sign than the others
      assert.include(yield* refused(Abi.int8, words(`00${"ff".repeat(30)}80`)), "is not int8");
      assert.include(yield* refused(Abi.int8, words(`ff${"00".repeat(30)}7f`)), "is not int8");
      assert.strictEqual(yield* Abi.decode(Abi.int8, words(`${"ff".repeat(31)}80`)), -128);
      assert.strictEqual(yield* Abi.decode(Abi.int8, words("7f")), 127);
      assert.strictEqual(yield* Abi.decode(Abi.int256, words(ff)), -1n);
    }),
  );

  it.effect("fixed bytes with bits below their size", () =>
    Effect.gen(function* () {
      assert.include(yield* refused(Abi.bytes4, words(left("aabbccdd01"))), "is not bytes4");
      assert.include(yield* refused(Abi.bytes31, words(ff)), "is not bytes31");
      assert.strictEqual(yield* Abi.decode(Abi.bytes4, words(left("aabbccdd"))), "0xaabbccdd");
    }),
  );

  it.effect("data built to be read again and again: no ten billion reads", () =>
    Effect.gen(function* () {
      // ten levels of arrays, each one ten offsets to the array that follows it
      let type: Abi.Type<any> = Abi.uint256;
      for (let depth = 0; depth < 10; depth++) type = Abi.array(type);
      const level = ["a", ...Array.from({ length: 10 }, () => "140")];
      const data = words("20", ...Array.from({ length: 10 }, () => level).flat(), "0");
      const started = performance.now();
      assert.strictEqual(
        yield* refused(type, data),
        `Cannot decode uint256${"[]".repeat(10)}: The same bytes are read again and again: offsets point at each other`,
      );
      assert.isBelow(performance.now() - started, 1000);
    }),
  );

  it.effect("a fixed array longer than any data", () =>
    Effect.gen(function* () {
      const huge = Abi.array(Abi.uint256, 2 ** 40);
      assert.include(yield* refused(huge, words("1", "2")), "no 1099511627776 items");
    }),
  );

  it.effect("hex that is not whole bytes, or not hex", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* refused(Abi.bool, "0x1"), "Expected whole bytes of hex, got 0x1");
      assert.include(yield* refused(Abi.bool, "0xzz"), "Expected a 0x-prefixed hex string");
      assert.include(
        yield* refused(Abi.bool, "01" as Hex.Hex),
        "Expected a 0x-prefixed hex string",
      );
    }),
  );
});

// What Solidity's decoder lets through is let through here too.
describe("data that is unusual, and valid", () => {
  it.effect("bytes after the last value are ignored", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Abi.decode(Abi.uint256, words("7", ff, ff)), 7n);
      assert.strictEqual(yield* Abi.decode(Abi.string, `${words("20", "1", left("78"))}ffff`), "x");
    }),
  );

  it("values that share their bytes are each read, as Solidity and viem read them", () => {
    const read = (types: ReadonlyArray<Abi.Type<any>>, data: Hex.Hex) =>
      Result.getOrThrow(decodeParameters(types, Result.getOrThrow(Hex.toBytesResult(data))));

    // two empty texts with one length word
    const texts = words("40", "40", "0");
    assert.deepStrictEqual(read([Abi.string, Abi.string], texts), ["", ""]);
    assert.deepStrictEqual(decodeAbiParameters(parseAbiParameters("string, string"), texts), [
      "",
      "",
    ]);

    // two `bytes` with one tail
    const tails = words("40", "40", "2", left("abcd"));
    assert.deepStrictEqual(read([Abi.bytes, Abi.bytes], tails), ["0xabcd", "0xabcd"]);
    assert.deepStrictEqual(decodeAbiParameters(parseAbiParameters("bytes, bytes"), tails), [
      "0xabcd",
      "0xabcd",
    ]);
  });

  it.effect("a hundred texts that are all the same one decode", () =>
    Effect.gen(function* () {
      const offsets = Array.from({ length: 100 }, () => (100 * 32).toString(16));
      const data = words("20", "64", ...offsets, "1", left("78"));
      const texts = yield* Abi.decode(Abi.array(Abi.string), data);
      assert.deepStrictEqual(
        texts,
        Array.from({ length: 100 }, () => "x"),
      );
      assert.deepStrictEqual(decodeAbiParameters(parseAbiParameters("string[]"), data), [texts]);
    }),
  );

  it.effect("an offset may leave a gap, and what pads bytes is not read", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Abi.decode(Abi.string, words("40", ff, "1", left("78"))), "x");
      assert.strictEqual(
        yield* Abi.decode(Abi.bytes, words("20", "1", `ab${"ff".repeat(31)}`)),
        "0xab",
      );
    }),
  );

  it.effect("a text that is not UTF-8 reads with U+FFFD where it is not", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Abi.decode(Abi.string, words("20", "3", left("61ff62"))), "a�b");
    }),
  );

  it.effect("letters of either case in the hex", () =>
    Effect.gen(function* () {
      const data = words("FF").toUpperCase().replace("0X", "0x") as Hex.Hex;
      assert.strictEqual(yield* Abi.decode(Abi.uint8, data), 255);
    }),
  );
});
