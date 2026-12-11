import { assert, describe, it } from "@effect/vitest";
import { type Abi as ViemAbi, parseAbi } from "viem";
import { Abi } from "../../../src/index.ts";
import { formatAbi, jsonAbis, signatureAbis } from "./abis.ts";
import { functionAt, shapeOf } from "./shape.ts";

// A list of signatures and the JSON ABI viem parses it into declare the same contract: the two
// functions build equal definitions, each as a definer builds it by hand.
describe("Abi.parse and Abi.fromJson build equal definitions", () => {
  it.each(signatureAbis)(
    "%s: the signatures, and the JSON viem parses them into",
    (_, signatures, parsable) => {
      const parsed = Abi.parse(signatures as Array<string>);
      const fromJson = Abi.fromJson(parseAbi(parsable) as ViemAbi);
      assert.deepStrictEqual(shapeOf(parsed), shapeOf(fromJson));
    },
  );

  it.each(jsonAbis)(
    "%s: the JSON, and the signatures abitype formats it into",
    (_, abi, readable) => {
      const fromJson = Abi.fromJson(abi);
      const parsed = Abi.parse(formatAbi(readable) as Array<string>);
      assert.deepStrictEqual(shapeOf(parsed), shapeOf(fromJson));
    },
  );

  it("the items a list of signatures becomes are those viem parses it into", () => {
    const signatures = [
      "struct Leg { uint8 kind; bytes data; }",
      "struct Order { address maker; uint256[2] amounts; Leg[] legs; }",
      "function fill(Order order, (uint256 a, bool)[] calldata pairs) external payable returns (uint256 filled, bool)",
      "event Filled(address indexed maker, Order order, string indexed note)",
      "error TooLate(uint256 deadline, uint256)",
    ];
    const parsed = Abi.parse(signatures as Array<string>);
    assert.deepStrictEqual(shapeOf(parsed), shapeOf(Abi.fromJson(parseAbi(signatures) as ViemAbi)));
    assert.strictEqual(
      functionAt(parsed, "fill").signature,
      "fill((address,uint256[2],(uint8,bytes)[]),(uint256,bool)[])",
    );
  });
});
