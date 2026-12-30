import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Schema } from "effect";
import { parseErc6492Signature, serializeErc6492Signature } from "viem";
import { type Address, Hex, Signature } from "../../src/index.ts";
import { Whole } from "./keys.ts";

const END = "6492".repeat(16);
const word = (digits: string) => digits.padStart(64, "0");

describe("Signature.unwrap", () => {
  it.prop(
    "gives the parts viem wrote, and those viem reads",
    [Hex.sized(20), Whole, Whole],
    ([address, factoryData, signature]) => {
      const factory = address as Address.Address;
      const signed = serializeErc6492Signature({
        address: factory,
        data: factoryData,
        signature,
      });
      const parts = Signature.unwrap(signed);
      assert.deepStrictEqual(parts, { factory, factoryData, signature });
      const viem = parseErc6492Signature(signed);
      assert.deepStrictEqual(
        [parts.factory, parts.factoryData, parts.signature],
        [viem.address!.toLowerCase(), viem.data, viem.signature],
      );
    },
  );

  it.prop("gives any other signature back as it is", [Schema.NullOr(Whole)], ([any]) => {
    const signature = any ?? `0x${END.slice(2)}`;
    assert.deepStrictEqual(Signature.unwrap(signature), { signature });
  });

  it("takes one signature apart, and not the one inside it", () => {
    const factory = `0x${"11".repeat(20)}` as Address.Address;
    const inside = serializeErc6492Signature({ address: factory, data: "0x", signature: "0x12" });
    const outside = serializeErc6492Signature({
      address: factory,
      data: "0x34",
      signature: inside,
    });
    assert.strictEqual(Signature.unwrap(outside).signature, inside);
    assert.strictEqual(Signature.unwrap(inside).signature, "0x12");
  });

  it("never throws: bytes that end as one and hold none are given back", () => {
    const far = word("1") + word("f".repeat(64)) + word("f".repeat(64));
    for (const body of ["", "a", "ab", word("40"), far, "zz"]) {
      const signature = `0x${body}${END}` as Hex.Hex;
      assert.deepStrictEqual(Signature.unwrap(signature), { signature });
    }
  });

  it("says that the call is there when the factory is", () => {
    const { factory, factoryData, signature } = Signature.unwrap("0x");
    expectTypeOf(signature).toEqualTypeOf<Hex.Hex>();
    if (factory !== undefined) expectTypeOf(factoryData).toEqualTypeOf<Hex.Hex>();
  });
});
