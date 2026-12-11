/**
 * The floor: what Effect and Schema cost on their own, so that the other files
 * can tell the price of a guarantee from waste. Times are per 1,000 operations.
 *
 *   cd packages/bench && vpx src/speed/floor.bench.ts
 */
import { Effect, Exit, Result, Schema } from "effect";
import { compare } from "../harness.ts";
import { times } from "./fixtures/data.ts";

const FILE = "floor";
const K = 1000;
let n = 0;
const next = () => ++n;

await compare(FILE, "floor: a value through Result / Effect ×1000", {
  "plain call": times(K, () => next()),
  "Result.succeed": times(K, () => Result.succeed(next())),
  "runSync(succeed)": times(K, () => Effect.runSync(Effect.succeed(next()))),
  "runSync(fromResult)": times(K, () => Effect.runSync(Effect.fromResult(Result.succeed(next())))),
  "runSync(map(succeed))": times(K, () =>
    Effect.runSync(Effect.map(Effect.succeed(next()), (x) => x + 1)),
  ),
  "runSync(gen)": times(K, () =>
    Effect.runSync(
      Effect.gen(function* () {
        return yield* Effect.succeed(next());
      }),
    ),
  ),
  "runSync(fail) caught": times(K, () => Effect.runSyncExit(Effect.fail(next()))),
});

const decodeExit = Schema.decodeUnknownExit(Schema.String);
const decodeSync = Schema.decodeUnknownSync(Schema.String);
const is = Schema.is(Schema.String);
await compare(
  FILE,
  "floor: Schema.String decode of a string ×1000",
  {
    "typeof check": times(K, () => typeof "abc" === "string"),
    "Schema.is": times(K, () => is("abc")),
    "decodeUnknownExit (hoisted)": times(K, () => Exit.isSuccess(decodeExit("abc"))),
    "decodeUnknownExit (per call)": times(K, () =>
      Exit.isSuccess(Schema.decodeUnknownExit(Schema.String)("abc")),
    ),
    "decodeUnknownSync (hoisted)": times(K, () => decodeSync("abc") === "abc"),
  },
  { same: (value) => value },
);

const Big = Schema.BigInt;
const decodeBig = Schema.decodeUnknownExit(Big);
await compare(
  FILE,
  "floor: Schema.BigInt decode ×1000",
  {
    "typeof check": times(K, () => typeof 5n === "bigint"),
    "decodeUnknownExit (hoisted)": times(K, () => Exit.isSuccess(decodeBig(5n))),
  },
  { same: (value) => value },
);

const Pair = Schema.Struct({ a: Schema.BigInt, b: Schema.String });
const decodePair = Schema.decodeUnknownExit(Pair);
const pair = { a: 1n, b: "x" };
await compare(
  FILE,
  "floor: Schema.Struct({ a: BigInt, b: String }) decode ×1000",
  {
    "hand-written": times(K, () => {
      const ok = typeof pair.a === "bigint" && typeof pair.b === "string";
      return ok ? { a: pair.a, b: pair.b } : undefined;
    }),
    "decodeUnknownExit (hoisted)": times(K, () => {
      const exit = decodePair(pair);
      return Exit.isSuccess(exit) ? exit.value : undefined;
    }),
  },
  { same: (value) => value },
);

class Tagged extends Error {
  readonly _tag = "Tagged";
}
await compare(FILE, "floor: constructing an Error (stack trace) ×1000", {
  "plain object": times(K, () => ({ _tag: "Tagged", message: "x" })),
  "new Error": times(K, () => new Error("x")),
  "class extends Error": times(K, () => new Tagged("x")),
});
