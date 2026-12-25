import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { Address, Amount, Hash, Hex } from "../../src/index.ts";

interface Ways {
  readonly make: (text: string) => Effect.Effect<unknown, Error>;
  readonly makeResult: (text: string) => Result.Result<unknown, Error>;
  readonly makeUnsafe: (text: string) => unknown;
  /** Texts, and what each is read to. */
  readonly right: Readonly<Record<string, unknown>>;
  readonly wrong: ReadonlyArray<string>;
}

const word = "aB".repeat(32);

const modules: Readonly<Record<string, Ways>> = {
  Address: {
    ...Address,
    right: {
      "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2": "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
    },
    wrong: ["", "0x12", "0xc02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2"],
  },
  Hash: {
    ...Hash,
    right: { [`0x${word}`]: `0x${word.toLowerCase()}` },
    wrong: ["", word, `0x${word}00`, `0x${"zz".repeat(32)}`],
  },
  Hex: {
    ...Hex,
    right: { "0x": "0x", "0xAB": "0xab", "0x1B4": "0x1b4" },
    wrong: ["", "ab", "0XAB", "0xzz", "0xab "],
  },
  Amount: {
    make: (text) => Amount.parse(text, 6),
    makeResult: (text) => Amount.parseResult(text, 6),
    makeUnsafe: (text) => Amount.parseUnsafe(text, 6),
    right: { "1.5": 1_500_000n, "0": 0n },
    wrong: ["", "1,5", "1.1234567"],
  },
};

// The same three ways to build a value, whatever the module.
describe.each(Object.entries(modules))(
  "%s",
  (_, { make, makeResult, makeUnsafe, right, wrong }) => {
    it.effect("reads a text to the same value, as an effect, a Result and a constant", () =>
      Effect.gen(function* () {
        for (const [text, value] of Object.entries(right)) {
          assert.strictEqual(yield* make(text), value);
          assert.deepStrictEqual(makeResult(text), Result.succeed(value));
          assert.strictEqual(makeUnsafe(text), value);
        }
      }),
    );

    it.effect("fails with one error, which the constant throws", () =>
      Effect.gen(function* () {
        for (const text of wrong) {
          const error = yield* Effect.flip(make(text));
          assert.deepStrictEqual(Result.getOrThrow(Result.flip(makeResult(text))), error);
          try {
            makeUnsafe(text);
            assert.fail(`${JSON.stringify(text)} is taken`);
          } catch (thrown) {
            assert.deepStrictEqual(thrown, error);
          }
        }
      }),
    );
  },
);
