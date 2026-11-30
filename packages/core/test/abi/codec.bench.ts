/**
 * The codec next to viem, on 1,000 structs of five fields. Not a gate:
 *
 *   vp test bench test/abi/codec.bench.ts
 */
import { Result } from "effect";
import { decodeAbiParameters, encodeAbiParameters } from "viem";
import { describe, test } from "vite-plus/test";
import { Abi, type Address, Hex } from "../../src/index.ts";
import { decodeParameters, encodeParameters } from "../../src/abi/codec/parameters.ts";

const Position = Abi.struct({
  owner: Abi.address,
  amount: Abi.uint256,
  decimals: Abi.uint8,
  active: Abi.bool,
  id: Abi.bytes32,
});
const components = [
  { name: "owner", type: "address" },
  { name: "amount", type: "uint256" },
  { name: "decimals", type: "uint8" },
  { name: "active", type: "bool" },
  { name: "id", type: "bytes32" },
] as const;

const positions = Array.from({ length: 1000 }, (_, index) => ({
  owner: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2" as Address.Address,
  amount: 123456789012345678901234567890n + BigInt(index),
  decimals: 18,
  active: index % 2 === 0,
  id: `0x${"ab".repeat(32)}` as const,
}));

describe("1,000 structs of five fields", () => {
  test("each on its own", async ({ bench }) => {
    const types = [Position];
    const parameters = [{ type: "tuple", components }] as const;
    const bytes = positions.map((position) =>
      Result.getOrThrow(encodeParameters(types, [position])),
    );
    const hex = bytes.map(Hex.fromBytes);
    await bench.compare(
      bench("ethect encodeParameters", () => {
        for (const position of positions) encodeParameters(types, [position]);
      }),
      bench("viem encodeAbiParameters", () => {
        for (const position of positions) encodeAbiParameters(parameters, [position]);
      }),
      bench("ethect decodeParameters", () => {
        for (const data of bytes) decodeParameters(types, data);
      }),
      bench("viem decodeAbiParameters", () => {
        for (const data of hex) decodeAbiParameters(parameters, data);
      }),
    );
  });

  test("as one array", async ({ bench }) => {
    const types = [Abi.array(Position)];
    const parameters = [{ type: "tuple[]", components }] as const;
    const bytes = Result.getOrThrow(encodeParameters(types, [positions]));
    const hex = Hex.fromBytes(bytes);
    await bench.compare(
      bench("ethect encodeParameters", () => {
        encodeParameters(types, [positions]);
      }),
      bench("viem encodeAbiParameters", () => {
        encodeAbiParameters(parameters, [positions]);
      }),
      bench("ethect decodeParameters", () => {
        decodeParameters(types, bytes);
      }),
      bench("viem decodeAbiParameters", () => {
        decodeAbiParameters(parameters, hex);
      }),
    );
  });
});
