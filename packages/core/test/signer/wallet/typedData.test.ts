import { assert, describe, it } from "@effect/vitest";
import { Result } from "effect";
import { getTypesForEIP712Domain, hashTypedData, serializeTypedData } from "viem";
import * as TypedData from "../../../src/crypto/TypedData.ts";
import type { Signer } from "../../../src/index.ts";
import { chainOf, toJson } from "../../../src/signer/wallet/typedData.ts";
import * as fixtures from "../../crypto/typedData.fixtures.ts";

const json = (data: Signer.TypedData) => JSON.parse(Result.getOrThrow(toJson(data)));

describe("the chain typed data is for", () => {
  const on = (chainId: unknown) =>
    chainOf({ ...fixtures.mail, domain: { ...fixtures.mail.domain, chainId } });

  it("is the chainId of its domain, however it is written", () => {
    assert.strictEqual(chainOf(fixtures.mail), 1);
    for (const written of [8453, 8453n, "8453", "0x2105"]) {
      assert.strictEqual(on(written), 8453, typeof written);
    }
  });

  it("is none for a domain without one, or with one that is no number", () => {
    assert.strictEqual(chainOf(fixtures.everything), undefined);
    const noNumber = [undefined, null, "", "mainnet", "1.5", "-1", 1.5, {}, [1], true];
    for (const [index, written] of noNumber.entries()) {
      assert.strictEqual(on(written), undefined, `at index ${index}`);
    }
  });
});

describe("typed data as a wallet takes it", () => {
  for (const [name, data] of Object.entries(fixtures.all)) {
    it(`${name}: what a wallet reads hashes to what a local key signs`, () => {
      // a wallet has the JSON alone: every number in it is a string or a JSON number
      assert.strictEqual(hashTypedData(json(data)), Result.getOrThrow(TypedData.digest(data)));
    });

    it(`${name}: is the JSON viem sends, once the domain type is declared`, () => {
      const domain = data.domain as Parameters<typeof getTypesForEIP712Domain>[0]["domain"];
      const types = { EIP712Domain: getTypesForEIP712Domain({ domain }), ...data.types };
      const viem = JSON.parse(serializeTypedData({ ...data, types } as never));
      // viem writes addresses in lowercase, which changes no hash
      const lowered = (value: unknown) => JSON.parse(JSON.stringify(value).toLowerCase());
      assert.deepStrictEqual(lowered(json(data)), lowered(viem));
    });
  }

  it("declares EIP712Domain from the fields the domain has, in the order of the standard", () => {
    const { types } = json({
      ...fixtures.mail,
      domain: { verifyingContract: fixtures.mail.domain["verifyingContract"], name: "Ether Mail" },
    });
    assert.deepStrictEqual(types.EIP712Domain, [
      { name: "name", type: "string" },
      { name: "verifyingContract", type: "address" },
    ]);
    assert.deepStrictEqual(Object.keys(types), ["EIP712Domain", "Person", "Mail"]);
  });

  it("leaves a declared EIP712Domain as it is", () => {
    assert.deepStrictEqual(json(fixtures.declaredDomain).types, fixtures.declaredDomain.types);
  });

  it("writes every bigint in decimal, however deep", () => {
    const { message } = json(fixtures.permit);
    assert.strictEqual(message.value, "1000000");
    assert.strictEqual(message.deadline, (2n ** 256n - 1n).toString());
    const text = Result.getOrThrow(toJson(fixtures.permit2Batch));
    assert.notMatch(text, /\d+n\b/);
  });

  it("refuses typed data a local key would not sign, with the reason", () => {
    const refused = (data: Signer.TypedData) => Result.getOrThrow(Result.flip(toJson(data)));
    assert.strictEqual(
      refused({ ...fixtures.mail, primaryType: "Letter" }),
      "The primary type Letter is not declared",
    );
    // a domain field the standard does not define cannot be declared for the wallet
    assert.include(
      refused({ ...fixtures.mail, domain: { name: "Ether Mail", owner: "me" } }),
      "owner",
    );
    // nor is one that the declared domain leaves out: the wallet would show it, and not sign it
    assert.include(
      refused({
        ...fixtures.mail,
        types: { ...fixtures.mail.types, EIP712Domain: [{ name: "name", type: "string" }] },
      }),
      "which EIP712Domain does not declare",
    );
    assert.include(
      refused({ ...fixtures.permit, message: { ...fixtures.permit.message, value: -1n } }),
      "Permit.value",
    );
    assert.include(refused(fixtures.forgedOrder), "it would be signed as another type");
    assert.strictEqual(refused(undefined as never), "Typed data is not an object");
  });

  it("refuses typed data that cannot be written as JSON, and throws nothing", () => {
    const circular: Record<string, unknown> = { ...fixtures.mail.message };
    circular["itself"] = circular;
    assert.strictEqual(
      Result.getOrThrow(Result.flip(toJson({ ...fixtures.mail, message: circular }))),
      "it cannot be written as JSON",
    );
  });

  it("refuses in no time an object in so many places that its text would never end", () => {
    let shared: unknown = [];
    for (let level = 0; level < 60; level++) shared = [shared, shared];
    const declared = {
      domain: {},
      types: { Box: [{ name: "value", type: `uint8${"[]".repeat(61)}` }] },
      primaryType: "Box",
      message: { value: shared },
    };
    // a key signs it: the digest reads each array once
    assert.isTrue(Result.isSuccess(TypedData.digest(declared)));
    const beside = { ...fixtures.mail, message: { ...fixtures.mail.message, shared } };
    for (const data of [declared, beside]) {
      assert.strictEqual(
        Result.getOrThrow(Result.flip(toJson(data))),
        "it cannot be written as JSON",
      );
    }
  });
});
