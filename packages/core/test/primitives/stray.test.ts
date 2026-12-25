import { afterEach, assert, describe, it } from "@effect/vitest";
import { Result } from "effect";
import { Abi, Address, Hex, Transaction } from "../../src/index.ts";

// Characters that are no digit, by their code: beside the digits and the letters, controls, and
// some whose low byte is the code of a digit, as the Cyrillic "a" (0x430) and half a pair (0xd830).
const STRAYS = [
  0x0a, 0x20, 0x2f, 0x3a, 0x40, 0x47, 0x60, 0x67, 0x80, 0xb0, 0x130, 0x430, 0x2066, 0xd830, 0xdc61,
];
// Around each length at which hex is read in another way: 128 digits, and a thousand.
const DIGITS = [2, 64, 128, 130, 1022, 1024];

const PATTERN = /^0x[0-9a-fA-F]*$/;

const readers: Record<string, (hex: Hex.Hex) => Result.Result<unknown, unknown>> = {
  "Hex.toBytes": Hex.toBytesResult,
  "Abi.encode": (hex) => Abi.encodeResult(Abi.bytes, hex),
  "Abi.encodePacked": (hex) => Abi.encodePackedResult([Abi.bytes], [hex]),
  "Abi.decode": (hex) => Abi.decodeResult([], hex),
};

/** Where one stray character changes whether a text is read, against what the pattern says. */
const misread = (
  read: (hex: Hex.Hex) => Result.Result<unknown, unknown>,
): ReadonlyArray<string> => {
  const wrong: Array<string> = [];
  for (const length of DIGITS) {
    const text = `0x${"a1".repeat(length / 2)}`;
    for (const code of [0x46, ...STRAYS]) {
      const stray = String.fromCharCode(code);
      for (let at = 0; at < text.length; at++) {
        const hex = text.slice(0, at) + stray + text.slice(at + 1);
        if (Result.isSuccess(read(hex as Hex.Hex)) !== PATTERN.test(hex)) {
          wrong.push(`${code.toString(16)} at ${at} of ${length} digits`);
        }
      }
    }
  }
  // the first few say enough: a reader that checks nothing has thousands
  return wrong.slice(0, 5);
};

// what an engine has when it reads hex itself, as since 2025
const natives = [
  [Uint8Array, "fromHex"],
  [Uint8Array.prototype, "setFromHex"],
] as const;
const found = natives.map(([on, name]) => Object.getOwnPropertyDescriptor(on, name));

afterEach(() => {
  natives.forEach(([on, name], index) => {
    if (found[index] !== undefined) Object.defineProperty(on, name, found[index]);
  });
});

describe("one stray character in a hex, at each place", () => {
  it.each(Object.keys(readers))("%s refuses it", (name) => {
    assert.deepStrictEqual(misread(readers[name]!), []);
  });

  it.each(Object.keys(readers))("%s refuses it where the engine reads no hex itself", (name) => {
    for (const [on, native] of natives) Reflect.deleteProperty(on, native);
    assert.deepStrictEqual(misread(readers[name]!), []);
  });

  it("a transaction with one in its data is neither written nor hashed", () => {
    const stray = String.fromCharCode(0x430);
    for (const size of [64, 128, 5000]) {
      const data = `0x${stray}${stray}${"ab".repeat(size - 1)}` as Hex.Hex;
      const transaction = {
        type: "eip1559",
        chainId: 1,
        nonce: 0,
        gas: 100_000n,
        maxFeePerGas: 1n,
        maxPriorityFeePerGas: 1n,
        to: Address.zero,
        value: 0n,
        data,
      } as const;
      const signature = { r: 1n, s: 2n, yParity: 0 } as const;
      for (const written of [
        Transaction.serializeResult(transaction),
        Transaction.serializeResult(transaction, signature),
        Transaction.hashResult(transaction, signature),
      ]) {
        const { message } = Result.getOrThrow(Result.flip(written));
        assert.include(message, "data is not 0x-prefixed hex");
      }
    }
  });
});
