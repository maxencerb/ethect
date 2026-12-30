import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Transport } from "../../src/index.ts";
import { Debug } from "../../src/rpc.ts";

const call = {
  type: "CALL",
  from: `0x${"11".repeat(20)}`,
  gas: "0x1",
  gasUsed: "0x1",
  input: "0x",
} as const;

/** The trace of `depth` calls, each inside the one before, with `last` inside the last. */
const nested = (depth: number, last: ReadonlyArray<unknown>): unknown =>
  Array.from({ length: depth }).reduce<unknown>(
    (inside) => ({ ...call, calls: inside === undefined ? last : [inside] }),
    undefined,
  );

const trace = Debug.traceTransaction(`0x${"ab".repeat(32)}`, { tracer: "callTracer" });

const answering = (answer: unknown) =>
  Effect.provide(Layer.succeed(Transport.Transport)({ request: () => Effect.succeed(answer) }));

describe("an answer that nests", () => {
  it.effect("is read as deep as the EVM calls", () =>
    Effect.gen(function* () {
      let depth = 0;
      let frame: { readonly calls?: ReadonlyArray<any> } | undefined = yield* trace.pipe(
        answering(nested(1025, [])),
      );
      for (; frame !== undefined; frame = frame.calls?.[0]) depth++;
      assert.strictEqual(depth, 1025);
    }),
  );

  it.effect.each([
    ["deeper than the stack", 100_000, []],
    ["with something else at the bottom", 5000, [7]],
  ] as const)("is refused with a CodecError: %s", ([, depth, last]) =>
    Effect.gen(function* () {
      const answer = nested(depth, last);
      const error = yield* Effect.flip(trace.pipe(answering(answer)));
      assert(error._tag === "CodecError");
      assert.strictEqual(error.on, "result");
      assert.strictEqual(error.value, answer);
      assert.strictEqual(
        error.message,
        "Invalid result for debug_traceTransaction: It nests deeper than can be read",
      );
    }),
  );
});
