import { assert, describe, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema, SchemaAST } from "effect";
import * as Decoder from "../../src/internal/decoder.ts";
import { methods } from "../harness/namespaces.ts";
import { cases } from "../harness/night.ts";

const runs = cases({ day: 5, night: 200 });

// Values with their keys in order, bigints apart from numbers, and `undefined` from no key.
const canonical = (value: unknown) =>
  JSON.stringify(value, (_, item) =>
    typeof item === "bigint" ? `${item}n` : item === undefined ? "undefined" : item,
  );

/** What stands in place of a part of the params, whatever that part is. */
const wrong = [undefined, null, "0xzz", "0x1", "latest", -1, 1.5, -1n, 2n ** 256n, true, {}, []];

/** The params with each part, one at a time, replaced by each of the values of `wrong`. */
function* broken(value: unknown): Generator<unknown> {
  yield* wrong;
  if (Array.isArray(value)) {
    yield [...value, "0x"];
    yield value.slice(0, -1);
    for (const [index, item] of value.slice(0, 5).entries())
      for (const each of broken(item)) yield value.with(index, each);
  } else if (value !== null && typeof value === "object") {
    yield { ...value, extra: 1 };
    for (const [key, item] of Object.entries(value).slice(0, 20))
      for (const each of broken(item)) yield { ...value, [key]: each };
  }
}

/** Whether the params were written without Schema, which has to write the same. */
const agrees = (params: Schema.Codec<unknown>, value: unknown): boolean => {
  const written = Decoder.read(SchemaAST.flip(params.ast), "strict")(value);
  if (written === Decoder.invalid) return false;
  const exit = Schema.encodeUnknownExit(params)(value);
  assert.isTrue(Exit.isSuccess(exit), `wrote ${canonical(value)}, which Schema refuses`);
  assert.strictEqual(canonical(written), canonical(Exit.isSuccess(exit) && exit.value));
  return true;
};

// A request is written by the decoder of its schema turned around: to what Schema writes, or not
// at all, and then Schema writes it or says what is wrong.
describe("the params of a method", () => {
  for (const [method, variants] of methods) {
    variants.forEach(({ params }, index) => {
      const name = variants.length === 1 ? method : `${method} (variant ${index + 1})`;
      it.effect(`${name}: written as Schema writes them, and so is each break of them`, () =>
        Effect.gen(function* () {
          const checked = yield* Arbitrary.checkEffect(
            Arbitrary.schema(params as Schema.Codec<unknown>),
            (value) => {
              agrees(params, value);
              let left = 500;
              for (const each of broken(value)) if (left-- > 0) agrees(params, each);
              return true;
            },
            { runs },
          );
          assert.strictEqual(checked._tag, "Passed", Arbitrary.formatCheckFailure(checked));
        }),
      );
    });
  }

  it("of the methods a program calls most need no Schema", () => {
    const account = "0x00000000000000000000000000000000000000aa";
    const request = { from: account, to: account, value: 1n, data: "0xab", maxFeePerGas: 7n };
    for (const [method, ...params] of [
      ["eth_chainId"],
      ["eth_getBalance", account, "latest"],
      ["eth_getBalance", account, 12n],
      ["eth_getTransactionCount", account, "pending"],
      ["eth_getBlockByNumber", "latest", false],
      ["eth_getTransactionReceipt", `0x${"ab".repeat(32)}`],
      ["eth_sendRawTransaction", "0x02ab"],
      ["eth_call", request],
      ["eth_call", request, "latest"],
      ["eth_estimateGas", request, "pending"],
    ]) {
      const written = methods
        .get(method as string)!
        .some((variant) => agrees(variant.params, params));
      assert.isTrue(written, method as string);
    }
    // an override is a record, which no decoder reads: the whole request is Schema's
    const [call] = methods.get("eth_call")!;
    assert.isFalse(agrees(call!.params, [request, "latest", { [account]: { balance: 1n } }]));
  });
});
