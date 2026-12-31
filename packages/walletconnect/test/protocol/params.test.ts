import { assert, describe, it } from "@effect/vitest";
import * as Params from "../../src/protocol/params.ts";

describe("what a message of the other side holds", () => {
  it("is without a field that is of another type, and has the others", () => {
    const namespaces = { eip155: {} };
    assert.deepStrictEqual(
      Params.settle({
        controller: { publicKey: "00", metadata: 7 },
        namespaces,
        expiry: "never",
        sessionProperties: ["atomic"],
        scopedProperties: { "eip155:1": null },
        relay: { protocol: "irn" },
      }),
      { controller: { metadata: 7 }, namespaces, scopedProperties: { "eip155:1": null } },
    );
    assert.deepStrictEqual(Params.event({ event: { name: 1, data: null }, chainId: "eip155:1" }), {
      event: { data: null },
      chainId: "eip155:1",
    });
    for (const expiry of [1.5, 2 ** 60, "1", null]) {
      assert.deepStrictEqual(Params.extend({ expiry }), {}, String(expiry));
    }
  });

  it("is of an app too: what it proposes, asks, and says at the end", () => {
    const publicKey = "0a".repeat(32);
    assert.deepStrictEqual(
      Params.propose({
        relays: [{ protocol: "irn" }],
        proposer: { publicKey, metadata: { name: "App" } },
        requiredNamespaces: {},
        optionalNamespaces: 7,
      }),
      {
        proposer: { publicKey, metadata: { name: "App" } },
        requiredNamespaces: {},
        optionalNamespaces: 7,
      },
    );
    assert.deepStrictEqual(Params.propose({ proposer: { publicKey: 1 }, requiredNamespaces: {} }), {
      proposer: {},
      requiredNamespaces: {},
    });
    assert.deepStrictEqual(
      Params.request({
        chainId: 1,
        request: { method: "personal_sign", params: ["0x"], expiryTimestamp: "soon", expiry: 9 },
      }),
      { chainId: 1, request: { method: "personal_sign", params: ["0x"], expiry: 9 } },
    );
    assert.deepStrictEqual(Params.request({ chainId: "eip155:1", request: "personal_sign" }), {
      chainId: "eip155:1",
    });
    assert.deepStrictEqual(Params.end({ code: 6000, message: "bye" }), { message: "bye" });
    assert.deepStrictEqual(Params.end({ code: 6000, message: { text: "bye" } }), {});
  });

  it("is nothing for what is no object", () => {
    for (const other of [undefined, null, 7, "text", [], [{ expiry: 1 }]]) {
      assert.deepStrictEqual(Params.extend(other), {}, JSON.stringify(other));
    }
  });
});
