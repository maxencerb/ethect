import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { Transport } from "../../src/index.ts";
import { CallFrame, Debug, Method } from "../../src/rpc.ts";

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

  it.effect("is refused with a CodecError: something else where the calls of the EVM end", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(trace.pipe(answering(nested(1025, [7]))));
      assert(error._tag === "CodecError");
      assert.include(error.message, "Invalid result for debug_traceTransaction: ");
    }),
  );

  it.effect("is refused with a CodecError by a method of your own", () =>
    Effect.gen(function* () {
      interface Node {
        readonly calls: ReadonlyArray<Node>;
      }
      const node: Schema.Codec<Node> = Schema.Struct({
        calls: Schema.Array(Schema.suspend((): Schema.Codec<Node> => node)),
      });
      const own = Method.make()("own_tree", [], node);
      assert.lengthOf((yield* own().pipe(answering(nested(3, [])))).calls, 1);
      const error = yield* Effect.flip(own().pipe(answering(nested(100_000, []))));
      assert(error._tag === "CodecError");
      assert.strictEqual(
        error.message,
        "Invalid result for own_tree: It nests deeper than can be read",
      );
    }),
  );

  it.effect("a call that made calls is read as it is, and written back", () =>
    Effect.gen(function* () {
      const wire = {
        ...call,
        calls: [
          { ...call, calls: [] },
          { ...call, gas: "0x2" },
        ],
      };
      const frame = yield* Schema.decodeUnknownEffect(CallFrame.schema)(wire);
      assert.deepStrictEqual(
        frame.calls?.map(({ gas, calls }) => [gas, calls]),
        [
          [1n, []],
          [2n, undefined],
        ],
      );
      assert.deepStrictEqual(yield* Schema.encodeEffect(CallFrame.schema)(frame), wire);
    }),
  );
});
