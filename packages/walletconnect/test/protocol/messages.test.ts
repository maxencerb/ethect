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
  it("is kept by the relay for as long as the SDK has it kept", () => {
    assert.deepStrictEqual(Messages.asking("wc_sessionRequest"), {
      tag: 1108,
      ttl: 900,
      prompt: true,
    });
    assert.deepStrictEqual(Messages.answering("wc_sessionRequest"), {
      tag: 1109,
      ttl: 900,
      prompt: false,
    });
  });

  it("is handed over in one way when nobody knows its method, whatever that is", () => {
    const posting = { tag: 0, ttl: 86_400, prompt: false };
    for (const method of ["wc_unknown", "", "constructor", "toString", "__proto__"]) {
      assert.deepStrictEqual(Messages.asking(method), posting, method);
      assert.deepStrictEqual(Messages.answering(method), posting, method);
    }
  });

  it("reads a refusal with no code and no words: a wallet answers `{}`", () => {
    assert.deepStrictEqual(refusal({}), { code: undefined, data: undefined, said: "" });
    assert.deepStrictEqual(refusal("no"), { code: undefined, data: undefined, said: "" });
    assert.deepStrictEqual(refusal({ code: 5000, message: "User rejected.", data: [1] }), {
      code: 5000,
      data: [1],
      said: "User rejected.",
    });
    // a terminal would obey it
    const { said } = refusal({ code: 5000, message: `${String.fromCharCode(27)}[2Jgone` });
    assert.strictEqual(said, "⟨U+001B⟩[2Jgone");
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

  it("reads the result of an answer that has an error beside it: the wallet did it", () => {
    const outcome = (answer: object) => {
      const message = read({ id: 1, jsonrpc: "2.0", ...answer });
      assert(message?._tag === "Answer");
      return Result.isSuccess(message.outcome) ? message.outcome.success : "refused";
    };
    assert.strictEqual(outcome({ result: "0xabc", error: null }), "0xabc");
    assert.strictEqual(outcome({ result: "0xabc", error: {} }), "0xabc");
    assert.strictEqual(outcome({ result: null, error: { code: 5000 } }), "refused");
    assert.isNull(outcome({ result: null, error: null }));
    assert.strictEqual(outcome({ error: null }), "refused");
  });

  it("puts a message among the others by its id, when that is a whole number", () => {
    assert.strictEqual(Messages.orderOf(1_798_069_190_024_123), 1_798_069_190_024_123);
    assert.strictEqual(Messages.orderOf("17"), 17);
    for (const id of ["a-uuid", "", "1e400", 1.5, "1798069190024123456789"]) {
      assert.isUndefined(Messages.orderOf(id), String(id));
    }
    // JSON has no such number: nobody could be answered under it
    assert.isUndefined(Messages.read('{"id":1e400,"method":"wc_sessionUpdate"}'));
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
