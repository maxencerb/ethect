import { assert, describe, it } from "@effect/vitest";
import * as RpcError from "../../src/errors/RpcError.ts";
import { TransportError } from "../../src/errors/TransportError.ts";
import { reworded } from "../../src/internal/reworded.ts";

const say = (said: string) => `It was not sent. ${said}. Try again`;

describe("reworded", () => {
  it("keeps the code, the reason and the data of a node's error, and says it another way", () => {
    const error = RpcError.fromWire({
      code: 3,
      message: "execution reverted.",
      data: "0x08c379a0",
    });
    const told = reworded(error, say);
    assert.strictEqual(told.message, "It was not sent. execution reverted. Try again");
    assert.deepInclude(told, { _tag: "RpcError", code: 3, data: "0x08c379a0" });
    assert.deepStrictEqual(told.reason, error.reason);
  });

  it("has no data where the node gave none", () => {
    const told = reworded(RpcError.fromWire({ code: -32000, message: "no" }), say);
    assert.isTrue(told._tag === "RpcError" && told.data === undefined);
  });

  it("keeps why a node was not reached, and the error itself", () => {
    const error = new TransportError({ reason: { _tag: "Closed" }, message: "The socket closed" });
    const told = reworded(error, say);
    assert.deepStrictEqual(told.reason, error.reason);
    assert.strictEqual(told.cause, error);
    assert.strictEqual(told.message, "It was not sent. The socket closed. Try again");
  });
});
