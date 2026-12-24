import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { TestClock } from "effect/testing";
import * as Ids from "../../src/protocol/ids.ts";
import * as Messages from "../../src/protocol/messages.ts";

const read = (message: unknown) => Messages.read(JSON.stringify(message));

const refusal = (error: unknown) => {
  const message = read({ id: 1, jsonrpc: "2.0", error });
  assert(message?._tag === "Answer" && Result.isFailure(message.outcome));
  const { code, data, message: said } = message.outcome.failure;
  return { code, data, said };
};

describe("messages", () => {
  it("reads a refusal with no code and no words: a wallet answers `{}`", () => {
    assert.deepStrictEqual(refusal({}), { code: undefined, data: undefined, said: "" });
    assert.deepStrictEqual(refusal("no"), { code: undefined, data: undefined, said: "" });
    assert.deepStrictEqual(refusal({ code: 5000, message: "User rejected.", data: [1] }), {
      code: 5000,
      data: [1],
      said: "User rejected.",
    });
  });

  it("reads a result that is nothing, and no message in what is none", () => {
    const answer = read({ id: "7", result: null });
    assert(answer?._tag === "Answer" && Result.isSuccess(answer.outcome));
    assert.isNull(answer.outcome.success);
    for (const other of [
      null,
      7,
      "text",
      [],
      {},
      { id: 1 },
      { id: null, result: 1 },
      { result: 1 },
    ]) {
      assert.isUndefined(read(other));
    }
    assert.isUndefined(Messages.read("{"));
  });

  it("answers `null` for a result that is undefined: without a result it would be no answer", () => {
    const text = Messages.answer(1, Result.succeed(undefined));
    assert.deepStrictEqual(JSON.parse(text!), { jsonrpc: "2.0", id: 1, result: null });
  });

  it("does not write what JSON cannot", () => {
    assert.isUndefined(Messages.request(1, "eth_sendTransaction", [{ value: 1n }]));
  });

  it.effect("has ids of 16 digits that only grow", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_798_069_190_024);
      const next = yield* Ids.make;
      const ids = yield* Effect.replicateEffect(next, 5000);
      yield* TestClock.setTime(1_798_069_190_000);
      ids.push(yield* next);
      for (const [index, id] of ids.entries()) {
        assert.isTrue(Number.isSafeInteger(id));
        assert.strictEqual(String(id).length, 16);
        if (index > 0) assert.isAbove(id, ids[index - 1]!);
      }
    }),
  );
});
