import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit } from "effect";
import { RpcError, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { batched } from "../../src/transport/batched.ts";
import * as JsonRpc from "../../src/transport/jsonRpc.ts";

const receipt = Eth.getTransactionReceipt(`0x${"ab".repeat(32)}`);

/** An escape of a terminal, a bell, and a mark that turns what follows it around. */
const hidden = String.fromCodePoint(0x1b, 0x07, 0x202e);

describe("a message of a node", () => {
  it.each([
    ["a text", "timeout"],
    ["a code that is text", { code: "-32005", message: "limit exceeded" }],
    ["no message", { code: -32005 }],
    ["nothing in it", {}],
    ["a list", []],
  ])("a result beside an error that cannot be read is no answer: %s", (_, error) => {
    for (const result of [null, "0x1"]) {
      const message = JsonRpc.read({ jsonrpc: "2.0", id: 1, result, error });
      assert.deepStrictEqual(message, { _tag: "Unreadable", id: 1 });
    }
  });

  it.each([
    ["null", null],
    ["false", false],
    ["no text", ""],
  ])("an error that says there is none leaves the result: %s", (_, error) => {
    const message = JsonRpc.read({ jsonrpc: "2.0", id: 1, result: null, error });
    assert.deepStrictEqual(message, { _tag: "Answer", id: 1, outcome: Exit.succeed(null) });
  });

  it("what cannot be read is said with no character that a terminal obeys", () => {
    const { message } = JsonRpc.malformed(`${hidden}[2J of\na node`);
    assert.strictEqual(
      message,
      "The answer is not valid JSON-RPC: <U+001B><U+0007><U+202E>[2J of a node",
    );
  });

  it("an error is said so too, on the lines it was written on", () => {
    const wire = { code: 3, message: `execution reverted: ${hidden}\tone\ntwo` };
    const error = RpcError.fromWire(wire);
    assert.strictEqual(error.reason._tag, "ExecutionReverted");
    assert.strictEqual(error.message, "execution reverted: <U+001B><U+0007><U+202E>\tone\ntwo");
  });
});

describe("the answers to a batch", () => {
  it.effect("a failure is made for a call of the batch, and for nothing else in the answer", () =>
    Effect.gen(function* () {
      let made = 0;
      let id = 0;
      const request = batched(
        {},
        {
          nextId: () => id++,
          write: JsonRpc.stringify,
          exchange: () =>
            Effect.succeed({
              read: JsonRpc.read,
              json: [
                ...Array.from({ length: 1000 }, () => 0),
                ...Array.from({ length: 1000 }, () => ({ id: 0, error: "limit exceeded" })),
                ...Array.from({ length: 1000 }, () => ({ id: 7, error: { code: 1, message: "" } })),
                { id: 1, result: null },
              ],
              unanswered: () => JsonRpc.malformed(""),
            }),
          failing: (_method, _sent, failure) => failure,
          sealed: () => (failure) => (made++, failure),
        },
      );
      const [first, second] = yield* Effect.all([Effect.exit(receipt), Effect.exit(receipt)], {
        concurrency: "unbounded",
      }).pipe(Effect.provideService(Transport.Transport, { request }));
      assert.isTrue(Exit.isFailure(first));
      assert.deepStrictEqual(second, Exit.succeed(null));
      assert.strictEqual(made, 1);
    }),
  );
});
