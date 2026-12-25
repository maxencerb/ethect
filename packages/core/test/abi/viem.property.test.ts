import { assert, describe, it } from "@effect/vitest";
import { Result } from "effect";
import { decodeAbiParameters, encodeAbiParameters, parseAbiParameters } from "viem";
import { Abi, Hex } from "../../src/index.ts";
import { decodeParameters, encodeParameters, signatureOf } from "../../src/abi/codec/parameters.ts";
import { typeAndValue, written } from "./generated.ts";
import type { AbiError } from "../../src/errors/AbiError.ts";

const address = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2" as never;

/** `address token, uint8[]` as a signature writes it: `(address,uint8[])`. */
const canonical = (parameters: string) =>
  `(${parameters.replaceAll(/(?<=[\w\])]) \w+/g, "").replaceAll(", ", ",")})`;

/** Encodes with both, expects the same bytes, and expects them to decode to the values. */
const same = (types: ReadonlyArray<Abi.Type<any>>, signature: string, values: Array<unknown>) => {
  const bytes = Result.getOrThrow(encodeParameters(types, values));
  assert.strictEqual(signatureOf(types), canonical(signature));
  assert.strictEqual(
    Hex.fromBytes(bytes),
    encodeAbiParameters(parseAbiParameters(signature), values),
  );
  assert.deepStrictEqual(Result.getOrThrow(decodeParameters(types, bytes)), values);
};

describe("the same bytes as viem", () => {
  it.prop(
    "for types and values made up at random",
    [typeAndValue],
    ([{ type, parameter, value }]) => {
      const bytes = Result.getOrThrow(encodeParameters([type], [value]));
      assert.strictEqual(Hex.fromBytes(bytes), encodeAbiParameters([parameter], [value]));
      assert.deepStrictEqual(Result.getOrThrow(decodeParameters([type], bytes)), [written(value)]);
    },
    { arbitrary: { runs: 500 } },
  );

  it.prop(
    "for several values at once, as the arguments of a call are",
    [typeAndValue, typeAndValue, typeAndValue],
    (generated) => {
      const types = generated.map(({ type }) => type);
      const values = generated.map(({ value }) => value);
      const bytes = Result.getOrThrow(encodeParameters(types, values));
      const parameters = generated.map(({ parameter }) => parameter);
      assert.strictEqual(Hex.fromBytes(bytes), encodeAbiParameters(parameters, values));
      assert.deepStrictEqual(
        Result.getOrThrow(decodeParameters(types, bytes)),
        values.map(written),
      );
    },
    { arbitrary: { runs: 200 } },
  );

  it("where the engine reads no hex itself, as before 2025", () => {
    const native = Object.getOwnPropertyDescriptor(Uint8Array.prototype, "setFromHex")!;
    Reflect.deleteProperty(Uint8Array.prototype, "setFromHex");
    try {
      same([Abi.address, Abi.bytes32], "address, bytes32", [address, `0x${"a1".repeat(32)}`]);
      same([Abi.bytes, Abi.bytes], "bytes, bytes", [`0x${"0f".repeat(200)}`, "0x"]);
      const [upper, lower] = ["AF", "af"].map((byte) =>
        Result.getOrThrow(Abi.encodeResult(Abi.bytes, `0x${byte.repeat(33)}`)),
      );
      assert.strictEqual(upper, lower);
    } finally {
      Object.defineProperty(Uint8Array.prototype, "setFromHex", native);
    }
  });

  it("for every integer size, at its bounds", () => {
    const types = Abi as unknown as Record<string, Abi.Type<number | bigint>>;
    for (let bits = 8; bits <= 256; bits += 8) {
      const fit = (value: bigint) => (bits <= 48 ? Number(value) : value);
      const most = 2n ** BigInt(bits) - 1n;
      const half = 2n ** BigInt(bits - 1);
      same([types[`uint${bits}`]!], `uint${bits}`, [fit(0n)]);
      same([types[`uint${bits}`]!], `uint${bits}`, [fit(most)]);
      same([types[`int${bits}`]!], `int${bits}`, [fit(-half)]);
      same([types[`int${bits}`]!], `int${bits}`, [fit(half - 1n)]);
      same([types[`int${bits}`]!], `int${bits}`, [fit(-1n)]);
      for (const [name, value] of [
        [`uint${bits}`, -1n],
        [`uint${bits}`, most + 1n],
        [`int${bits}`, -half - 1n],
        [`int${bits}`, half],
      ] as const) {
        const refused = encodeParameters([types[name]!], [fit(value)]);
        assert.isTrue(Result.isFailure(refused), `${name} takes ${value}`);
        assert.include(
          (Result.getOrThrow(Result.flip(refused)) as AbiError).message,
          `does not fit in ${name}`,
        );
      }
    }
  });

  it("for every size of fixed bytes", () => {
    const types = Abi as unknown as Record<string, Abi.Type<Hex.Hex>>;
    for (let size = 1; size <= 32; size++) {
      same([types[`bytes${size}`]!], `bytes${size}`, [`0x${"e1".repeat(size)}`]);
    }
  });

  it("for what is empty", () => {
    same([Abi.string, Abi.bytes], "string, bytes", ["", "0x"]);
    same([Abi.array(Abi.uint256)], "uint256[]", [[]]);
    same([Abi.array(Abi.string)], "string[]", [[]]);
    same([Abi.array(Abi.array(Abi.bytes))], "bytes[][]", [[[], ["0x"], []]]);
    same(
      [Abi.struct({ texts: Abi.array(Abi.string), data: Abi.bytes })],
      "(string[] texts, bytes data)",
      [{ texts: ["", ""], data: "0x" }],
    );
    // no value at all: a call of a function without arguments
    assert.deepStrictEqual(Result.getOrThrow(encodeParameters([], [])), new Uint8Array(0));
    assert.strictEqual(encodeAbiParameters([], []), "0x");
    assert.deepStrictEqual(Result.getOrThrow(decodeParameters([], new Uint8Array(0))), []);
    assert.strictEqual(signatureOf([]), "()");
  });

  it("for a value three levels deep", () => {
    const Leg = Abi.struct({ token: Abi.address, path: Abi.array(Abi.bytes3) });
    const Route = Abi.struct({ legs: Abi.array(Leg, 2), note: Abi.string });
    const Order = Abi.tuple([Abi.array(Route), Abi.int24]);
    const leg = { token: address, path: ["0x010203", "0xa1b2c3"] };
    same(
      [Order, Abi.bool],
      "(((address token, bytes3[] path)[2] legs, string note)[], int24), bool",
      [
        [
          [
            { legs: [leg, { ...leg, path: [] }], note: "à deux" },
            { legs: [leg, leg], note: "" },
          ],
          -7,
        ],
        true,
      ],
    );
  });

  it("for texts in any script, and bytes of any length", () => {
    const text = "ascii, accentué, 日本語, 🦄 and a\u0000nul";
    same([Abi.string, Abi.bytes, Abi.string], "string, bytes, string", [
      text,
      `0x${"ab".repeat(33)}`,
      "x".repeat(32),
    ]);
    // a byte order mark is kept: it is part of the text
    same([Abi.string], "string", ["﻿marked"]);
  });

  it("reads what viem wrote, addresses in lowercase", () => {
    const data = encodeAbiParameters(parseAbiParameters("address, uint8[]"), [
      "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
      [1, 2],
    ]);
    const bytes = Result.getOrThrow(Hex.toBytesResult(data));
    const types = [Abi.address, Abi.array(Abi.uint8)];
    assert.deepStrictEqual(Result.getOrThrow(decodeParameters(types, bytes)), [address, [1, 2]]);
    // viem checksums the address it reads, and is otherwise the same
    assert.deepStrictEqual(decodeAbiParameters(parseAbiParameters("address, uint8[]"), data), [
      "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
      [1, 2],
    ]);
  });
});
