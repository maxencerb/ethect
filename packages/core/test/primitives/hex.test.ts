import { assert, describe, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import * as viem from "viem";
import { Hash, Hex } from "../../src/index.ts";

const Size = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 64 }));
const Index = Schema.Int.check(Schema.isBetween({ minimum: -40, maximum: 40 }));
const bytesOf = (hex: Hex.Hex) => Result.getOrThrow(Hex.toBytesResult(hex));

describe("Hex: parts of a value", () => {
  it("fills with zeros on either side, and leaves a longer value as it is", () => {
    assert.strictEqual(Hex.padStart("0x1234", 4), "0x00001234");
    assert.strictEqual(Hex.padEnd("0x1234", 4), "0x12340000");
    assert.strictEqual(Hex.padStart("0x", 2), "0x0000");
    assert.strictEqual(Hex.padStart("0x123456", 2), "0x123456");
    assert.strictEqual(Hex.padEnd("0x123456", 2), "0x123456");
  });

  it("pads by whole bytes, and leaves a value as it is for a size that is none", () => {
    for (const pad of [Hex.padStart, Hex.padEnd]) {
      assert.strictEqual(pad("0x", 1.5), "0x00");
      for (const size of [-1, Number.NaN, 2 ** 30, Number.POSITIVE_INFINITY]) {
        assert.strictEqual(pad("0x01", size), "0x01");
      }
    }
  });

  it("takes bytes from the start or from the end", () => {
    const topic = "0x000000000000000000000000c02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
    assert.strictEqual(Hex.slice(topic, -20), "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2");
    assert.strictEqual(Hex.slice("0x11223344", 0, 2), "0x1122");
    assert.strictEqual(Hex.slice("0x11223344", 1, -1), "0x2233");
    assert.strictEqual(Hex.slice("0x11223344"), "0x11223344");
    // no further than there are bytes, where viem throws
    assert.strictEqual(Hex.slice("0x1122", 4), "0x");
    assert.strictEqual(Hex.slice("0x1122", 1, 9), "0x22");
    assert.strictEqual(Hex.slice("0x1122", 2, 1), "0x");
    // half a byte is none, on either side: the bytes are never cut in two
    assert.strictEqual(Hex.slice("0x11223344", 1.5, 2.9), "0x22");
    assert.strictEqual(Hex.slice("0x11223344", -1.5), "0x44");
  });

  it("removes the zeros of either side", () => {
    assert.strictEqual(Hex.trimStart("0x00001200"), "0x1200");
    assert.strictEqual(Hex.trimEnd("0x00120000"), "0x0012");
    // a byte is whole: half of it is never removed
    assert.strictEqual(Hex.trimStart("0x0001"), "0x01");
    assert.strictEqual(Hex.trimEnd("0x1000"), "0x10");
    for (const zeros of ["0x", "0x00", "0x0000"] as const) {
      assert.strictEqual(Hex.trimStart(zeros), "0x");
      assert.strictEqual(Hex.trimEnd(zeros), "0x");
    }
  });

  it("reads an odd number of digits with a zero in front, as toBytes does", () => {
    assert.strictEqual(Hex.padStart("0x123", 3), "0x000123");
    assert.strictEqual(Hex.padEnd("0x123", 3), "0x012300");
    assert.strictEqual(Hex.slice("0x123", 1), "0x23");
    assert.strictEqual(Hex.trimStart("0x123"), "0x0123");
    assert.strictEqual(Hex.trimEnd("0x100"), "0x01");
  });

  it.prop("slices as Uint8Array does", [Hex.schema, Index, Index], ([hex, start, end]) => {
    const bytes = bytesOf(hex);
    assert.strictEqual(Hex.slice(hex, start, end), Hex.fromBytes(bytes.slice(start, end)));
    assert.strictEqual(Hex.slice(hex, start), Hex.fromBytes(bytes.slice(start)));
  });

  it.prop("pads as viem does", [Schema.Uint8Array, Size], ([bytes, size]) => {
    const hex = Hex.fromBytes(bytes);
    if (bytes.length > size) {
      assert.strictEqual(Hex.padStart(hex, size), hex);
      assert.strictEqual(Hex.padEnd(hex, size), hex);
    } else {
      assert.strictEqual(Hex.padStart(hex, size), viem.pad(hex, { size }));
      assert.strictEqual(Hex.padEnd(hex, size), viem.pad(hex, { size, dir: "right" }));
      assert.strictEqual(Hex.trimStart(Hex.padStart(hex, size)), Hex.trimStart(hex));
      assert.strictEqual(Hex.trimEnd(Hex.padEnd(hex, size)), Hex.trimEnd(hex));
    }
  });
});

describe("Hex: text", () => {
  it.effect("reads the text its bytes write", () =>
    Effect.gen(function* () {
      for (const text of ["", "Hello, world!", "héllo ✓", "\uFEFFmarked", "a\u0000b"]) {
        assert.strictEqual(yield* Hex.toUtf8(Hex.fromUtf8(text)), text);
      }
      assert.strictEqual(yield* Hex.toUtf8("0x48656c6c6f"), "Hello");
    }),
  );

  it.effect("fails on bytes that are no text, and on what is no hex", () =>
    Effect.gen(function* () {
      for (const hex of ["0xff", "0xc3", "0xzz"] as const) {
        const error = yield* Effect.flip(Hex.toUtf8(hex));
        assert.strictEqual(error._tag, "HexError");
        assert.strictEqual(error.value, hex);
        assert.strictEqual(error.reason._tag, hex === "0xzz" ? "Characters" : "NotText");
      }
      assert.include((yield* Effect.flip(Hex.toUtf8("0xff"))).message, "Expected UTF-8 bytes");
    }),
  );
});

describe("Hash.keccak256Hex", () => {
  it.effect.prop("hashes the bytes, as viem does", [Schema.Uint8Array], ([bytes]) =>
    Effect.gen(function* () {
      const hex = Hex.fromBytes(bytes);
      assert.strictEqual(yield* Hash.keccak256Hex(hex), viem.keccak256(hex));
      assert.strictEqual(yield* Hash.keccak256Hex(hex), Hash.keccak256(bytes));
    }),
  );

  it.effect("says what is wrong with a hash: its characters, or how many there are", () =>
    Effect.gen(function* () {
      const reasonOf = (text: string) =>
        Effect.map(Effect.flip(Hash.make(text)), ({ reason }) => reason._tag);
      assert.strictEqual(yield* reasonOf("0x1234"), "Length");
      assert.strictEqual(yield* reasonOf(`0x${"zz".repeat(32)}`), "Characters");
    }),
  );

  it.effect("fails on what is no hex, or half a byte", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Hash.keccak256Hex("0xnope"));
      assert.strictEqual(error._tag, "HexError");
      const none = yield* Effect.flip(Hash.keccak256Hex(undefined as never));
      assert.strictEqual(
        none.message,
        "Expected a 0x-prefixed hex string, got a value of type undefined",
      );
      const half = yield* Effect.flip(Hash.keccak256Hex("0x123"));
      assert.strictEqual(half.message, "Expected two hex digits for each byte, got 0x123");
    }),
  );
});

describe("Hash.sha256", () => {
  it("gives the hash of the standard", () => {
    // FIPS 180-4, the example of one block
    assert.strictEqual(
      Hash.sha256(new TextEncoder().encode("abc")),
      "0xba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it.effect.prop("hashes hex as its bytes, as viem does", [Schema.Uint8Array], ([bytes]) =>
    Effect.gen(function* () {
      const hex = Hex.fromBytes(bytes);
      assert.strictEqual(yield* Hash.sha256Hex(hex), viem.sha256(hex));
      assert.strictEqual(yield* Hash.sha256Hex(hex), Hash.sha256(bytes));
    }),
  );

  it.effect("fails on what is no hex, or half a byte", () =>
    Effect.gen(function* () {
      for (const hex of ["0xnope", "0x123"] as const)
        assert.strictEqual((yield* Effect.flip(Hash.sha256Hex(hex)))._tag, "HexError");
    }),
  );
});
