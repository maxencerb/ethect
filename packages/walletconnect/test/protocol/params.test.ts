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

  it("is nothing for what is no object", () => {
    for (const other of [undefined, null, 7, "text", [], [{ expiry: 1 }]]) {
      assert.deepStrictEqual(Params.extend(other), {}, JSON.stringify(other));
    }
  });
});
