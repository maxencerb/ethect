import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { Call, Revert, TransportError } from "../../src/index.ts";
import { callsOf } from "./aggregates.ts";
import * as FakeNode from "./fakeNode.ts";
import * as FakeReader from "./fakeReader.ts";
import { echo, TOKEN } from "./reads.ts";

describe("Call.all", () => {
  it.effect("gives an empty tuple and an empty record without asking anyone", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      assert.deepStrictEqual(yield* Call.all([]).pipe(node.provide), []);
      assert.deepStrictEqual(yield* Call.all({}).pipe(node.provide), {});
      assert.deepStrictEqual(yield* Call.all([], { mode: "result" }).pipe(node.provide), []);
      assert.lengthOf(node.requests, 0);
    }),
  );

  it.effect("keeps the keys of a record with the values of their calls", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const read = Call.all({
        b: echo.at(TOKEN)(2n),
        a: echo.at(TOKEN)(1n),
        7: echo.at(TOKEN)(7n),
      });
      assert.deepStrictEqual(yield* read.pipe(node.provide), { a: 1n, b: 2n, 7: 7n });
    }),
  );

  it.effect("gets the calls concurrently from a reader that has no callMany", () =>
    Effect.gen(function* () {
      const reader = FakeReader.make(({ data }) =>
        data.endsWith("07")
          ? Effect.fail(new Revert.Unknown({ selector: "0xdeadbeef", data: "0xdeadbeef" }))
          : FakeNode.word(BigInt(`0x${data.slice(-64)}`)),
      );
      const calls = [echo.at(TOKEN)(1n), echo.at(TOKEN)(7n), echo.at(TOKEN)(3n)] as const;
      const [one, seven, three] = yield* Call.all(calls, { mode: "result", block: 5n }).pipe(
        reader.provide,
      );
      assert.deepStrictEqual([one, three], [Result.succeed(1n), Result.succeed(3n)]);
      assert.instanceOf(Result.isFailure(seven) && seven.failure, Revert.Unknown);
      assert.deepStrictEqual(
        reader.requests.map(({ block, batch }) => [block, batch]),
        [
          [5n, true],
          [5n, true],
          [5n, true],
        ],
      );
      assert.instanceOf(yield* Effect.flip(Call.all(calls).pipe(reader.provide)), Revert.Unknown);
    }),
  );

  it.effect("fails as a whole when the node fails, in either mode", () =>
    Effect.gen(function* () {
      const down = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The node cannot be reached",
      });
      const reader = FakeReader.make(() => Effect.fail(down));
      const calls = [echo.at(TOKEN)(1n), echo.at(TOKEN)(2n)];
      assert.strictEqual(yield* Effect.flip(Call.all(calls).pipe(reader.provide)), down);
      assert.strictEqual(
        yield* Effect.flip(Call.all(calls, { mode: "result" }).pipe(reader.provide)),
        down,
      );
    }),
  );

  it.effect("gives a call that cannot be encoded its own failure, and reads the others", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const calls = [echo.at(TOKEN)(1n), echo.at(TOKEN)(-1n), echo.at(TOKEN)(3n)] as const;
      const [one, refused, three] = yield* Call.all(calls, { mode: "result" }).pipe(node.provide);
      assert.deepStrictEqual([one, three], [Result.succeed(1n), Result.succeed(3n)]);
      assert.strictEqual(Result.isFailure(refused) && refused.failure._tag, "AbiError");
      assert.deepStrictEqual(
        callsOf(node).map(({ calls }) => calls?.length),
        [2],
      );
      const failure = yield* Effect.flip(Call.all(calls).pipe(node.provide));
      assert.strictEqual(failure._tag, "AbiError");
    }),
  );

  it.effect("answers the same call asked twice with one sub-call", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const read = echo.at(TOKEN)(4n);
      assert.deepStrictEqual(
        yield* Call.all([read, read, echo.at(TOKEN)(5n), read]).pipe(node.provide),
        [4n, 4n, 5n, 4n],
      );
      assert.deepStrictEqual(
        callsOf(node).map(({ calls }) => calls?.length),
        [2],
      );
    }),
  );
});
