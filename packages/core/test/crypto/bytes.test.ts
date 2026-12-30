import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";
import { bytesToHex, hexToBytes } from "viem";
import * as Bytes from "../../src/crypto/bytes.ts";

const MAX_UINT256 = 2n ** 256n - 1n;

/** How RLP writes an integer, a byte at a time: big-endian, no leading zero, zero as no byte. */
const byShifts = (value: bigint): Uint8Array => {
  const bytes: Array<number> = [];
  for (let rest = value; rest > 0n; rest >>= 8n) bytes.unshift(Number(rest & 0xffn));
  return Uint8Array.from(bytes);
};

const Uint256 = Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: MAX_UINT256 }));

describe("Bytes", () => {
  it.each([0n, 1n, 0x0fn, 0x7fn, 0x80n, 0xffn, 0x100n, 0xfffn, 0x1000n, 2n ** 64n, MAX_UINT256])(
    "writes %d as its bytes, with no leading zero",
    (value) => {
      assert.deepStrictEqual(Bytes.fromUint(value), byShifts(value));
    },
  );

  it.prop("writes any uint256 as shifting it a byte at a time does", [Uint256], ([value]) => {
    assert.deepStrictEqual(Bytes.fromUint(value), byShifts(value));
  });

  it("writes zero and below as no byte at all", () => {
    assert.strictEqual(Bytes.fromUint(0n).length, 0);
    assert.strictEqual(Bytes.fromUint(-1n).length, 0);
  });

  it.prop("reads digits in either case as viem does", [Schema.Uint8Array], ([bytes]) => {
    const digits = bytesToHex(bytes).slice(2);
    assert.deepStrictEqual(Bytes.fromDigits(digits), hexToBytes(`0x${digits}`));
    assert.deepStrictEqual(Bytes.fromDigits(digits.toUpperCase()), bytes);
    // from a position: past the `0x`, without a copy of the rest
    assert.deepStrictEqual(Bytes.fromDigits(`0x${digits}`, 2), bytes);
  });

  it("makes no byte of what is no digit, or half a byte, and does not throw", () => {
    // short and long: past 64 bytes the engine may read the digits itself
    for (const text of ["zz", "abc", `${"ab".repeat(100)}zz`, `${"ab".repeat(100)}a`, "ａｂ"]) {
      assert.strictEqual(Bytes.fromDigits(text).length, 0, text);
    }
  });

  it("reads hex of the size asked for, and nothing else", () => {
    assert.deepStrictEqual(Bytes.sized("0x00ff", 2), Uint8Array.of(0, 0xff));
    assert.deepStrictEqual(Bytes.sized("0xABcd", 2), Uint8Array.of(0xab, 0xcd));
    for (const [other, size] of [
      ["0x00ff", 3],
      ["0x00ff00", 2],
      ["0000ff", 2],
      ["0x0gff", 2],
      [12, 2],
      [undefined, 2],
    ] as const) {
      assert.isUndefined(Bytes.sized(other, size), `${String(other)} as ${size} bytes`);
    }
  });
});
