import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  parseErc6492Signature,
  parseErc8010Signature,
  serializeErc6492Signature,
  serializeErc8010Signature,
} from "viem";
import { type Address, Hex, Signature } from "../../src/index.ts";
import type { Authorization } from "../../src/rpc.ts";
import { accounts, Whole } from "./keys.ts";

const END = "6492".repeat(16);
const DELEGATES = "8010".repeat(16);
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

  it.effect.prop(
    "gives the delegation viem wrote, and the call that makes the account ready",
    [Hex.sized(20), Whole, Whole],
    ([address, data, signature]) =>
      Effect.gen(function* () {
        const { address: account, viem } = accounts[0]!;
        const delegate = `0x${"de".repeat(20)}` as Address.Address;
        const authorization = yield* Effect.promise(() =>
          viem.signAuthorization!({ address: delegate, chainId: 1, nonce: 7 }),
        );
        const to = address as Address.Address;
        const signed = serializeErc8010Signature({ address: to, authorization, data, signature });
        const parts = Signature.unwrap(signed);
        const { r, s, yParity } = authorization;
        const same = { address: delegate, chainId: 1n, nonce: 7n, r, s, yParity: yParity! };
        assert.deepStrictEqual(parts, { authorization: same, to, data, signature });
        assert.strictEqual(parts.signature, parseErc8010Signature(signed).signature);
        assert.strictEqual(yield* Signature.recoverAuthorization(same), account);
        // with nothing to do once it has its code, the call is to the account, and says nothing
        const ready = Signature.unwrap(serializeErc8010Signature({ authorization, signature }));
        assert.deepStrictEqual([ready.to, ready.data], [account, "0x"]);
      }),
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
      for (const end of [END, DELEGATES]) {
        const signature = `0x${body}${end}` as Hex.Hex;
        assert.deepStrictEqual(Signature.unwrap(signature), { signature });
      }
    }
  });

  it("says that the call is there when the factory is, or the authorization", () => {
    const { factory, factoryData, authorization, to, data, signature } = Signature.unwrap("0x");
    expectTypeOf(signature).toEqualTypeOf<Hex.Hex>();
    if (factory !== undefined) expectTypeOf(factoryData).toEqualTypeOf<Hex.Hex>();
    if (authorization === undefined) return;
    expectTypeOf(authorization).toEqualTypeOf<Authorization.Authorization>();
    expectTypeOf(to).toEqualTypeOf<Address.Address>();
    expectTypeOf(data).toEqualTypeOf<Hex.Hex>();
  });
});
