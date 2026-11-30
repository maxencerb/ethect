import { assert, describe, it } from "@effect/vitest";
import { Result } from "effect";
import { encodeAbiParameters, parseAbiParameters } from "viem";
import { Abi, Hex } from "../../src/index.ts";
import { decodeParameters, encodeParameters } from "../../src/abi/codec/parameters.ts";
import { left, words } from "./words.ts";

const ascii = (text: string) => Hex.fromUtf8(text);

/** The examples of the Solidity ABI specification: the arguments of each call, without its selector. */
const examples = [
  {
    call: "baz(uint32,bool)",
    types: [Abi.uint32, Abi.bool],
    values: [69, true],
    data: words("45", "1"),
  },
  {
    call: "bar(bytes3[2])",
    types: [Abi.array(Abi.bytes3, 2)],
    values: [[ascii("abc"), ascii("def")]],
    data: words(left("616263"), left("646566")),
  },
  {
    call: "sam(bytes,bool,uint256[])",
    types: [Abi.bytes, Abi.bool, Abi.array(Abi.uint256)],
    values: [ascii("dave"), true, [1n, 2n, 3n]],
    data: words("60", "1", "a0", "4", left("64617665"), "3", "1", "2", "3"),
  },
  {
    call: "f(uint256,uint32[],bytes10,bytes)",
    types: [Abi.uint256, Abi.array(Abi.uint32), Abi.bytes10, Abi.bytes],
    values: [0x123n, [0x456, 0x789], ascii("1234567890"), ascii("Hello, world!")],
    data: words(
      "123",
      "80",
      left("31323334353637383930"),
      "e0",
      "2",
      "456",
      "789",
      "d",
      left("48656c6c6f2c20776f726c6421"),
    ),
  },
  {
    call: "g(uint256[][],string[])",
    types: [Abi.array(Abi.array(Abi.uint256)), Abi.array(Abi.string)],
    values: [
      [[1n, 2n], [3n]],
      ["one", "two", "three"],
    ],
    data: words(
      "40", // where [[1, 2], [3]] is
      "140", // where ["one", "two", "three"] is
      "2",
      "40", // where [1, 2] is, from the first of these two offsets
      "a0", // where [3] is
      "2",
      "1",
      "2",
      "1",
      "3",
      "3",
      "60", // where "one" is, from the first of these three offsets
      "a0",
      "e0",
      "3",
      left("6f6e65"),
      "3",
      left("74776f"),
      "5",
      left("7468726565"),
    ),
  },
] as const;

describe("the examples of the Solidity ABI specification", () => {
  it.each(examples)("$call", ({ call, types, values, data }) => {
    const bytes = Result.getOrThrow(encodeParameters(types, values));
    assert.strictEqual(Hex.fromBytes(bytes), data);
    assert.deepStrictEqual(Result.getOrThrow(decodeParameters(types, bytes)), values);
    // and viem reads the specification the same way
    const parameters = parseAbiParameters(call.slice(call.indexOf("(") + 1, -1));
    assert.strictEqual(encodeAbiParameters(parameters, values as never), data);
  });
});
