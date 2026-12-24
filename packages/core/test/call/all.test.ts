import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Cause, Effect, Exit, Result } from "effect";
import {
  type AbiError,
  Call,
  type Hex,
  Revert,
  type Transport,
  TransportError,
} from "../../src/index.ts";
import { callsOf } from "./aggregates.ts";
import * as FakeNode from "./fakeNode.ts";
import * as FakeReader from "./fakeReader.ts";
import { echo, TOKEN } from "./reads.ts";

/** A read of `echo`, which returns its argument. */
const echoed = (value: bigint) => ({ to: TOKEN, data: echo(value) });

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
      const read = Call.all({ b: echoed(2n), a: echoed(1n), 7: echoed(7n) });
      assert.deepStrictEqual(yield* read.pipe(node.provide), { a: 1n, b: 2n, 7: 7n });
    }),
  );

  it.effect("reads a list in a record with the rest, in one eth_call", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const { data } = yield* Call.encode(echoed(5n));
      const read = yield* Call.all({
        many: [1n, 2n, 3n].map(echoed),
        one: echoed(4n),
        none: [],
        pair: [{ to: TOKEN, data }, echoed(6n)],
      }).pipe(node.provide);
      expectTypeOf(read).toEqualTypeOf<{
        readonly many: ReadonlyArray<bigint>;
        readonly one: bigint;
        readonly none: readonly [];
        readonly pair: readonly [Hex.Hex, bigint];
      }>();
      assert.deepStrictEqual(read, {
        many: [1n, 2n, 3n],
        one: 4n,
        none: [],
        pair: [FakeNode.word(5n), 6n],
      });
      assert.deepStrictEqual(
        callsOf(node).map(({ calls }) => calls?.length),
        [6],
      );
      // a call of a list that fails is the failure of the whole
      const failure = yield* Effect.flip(
        Call.all({ one: echoed(1n), many: [echoed(2n), echoed(-1n)] }).pipe(node.provide),
      );
      assert.strictEqual(failure._tag, "AbiError");
    }),
  );

  it.effect("gives the bytes of a raw entry, in a tuple and in a record, in one eth_call", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const { data } = yield* Call.encode(echoed(5n));
      const raw = { to: TOKEN, data };
      const [bytes, six] = yield* Call.all([raw, echoed(6n)]).pipe(node.provide);
      expectTypeOf(bytes).toEqualTypeOf<Hex.Hex>();
      assert.deepStrictEqual([bytes, six], [FakeNode.word(5n), 6n]);
      const record = yield* Call.all({ raw, seven: echoed(7n) }).pipe(node.provide);
      expectTypeOf(record).toEqualTypeOf<{ readonly raw: Hex.Hex; readonly seven: bigint }>();
      assert.deepStrictEqual(record, { raw: FakeNode.word(5n), seven: 7n });
      assert.deepStrictEqual(
        callsOf(node).map(({ calls }) => calls),
        [
          [TOKEN, TOKEN],
          [TOKEN, TOKEN],
        ],
      );
    }),
  );

  it.effect("gives a raw entry its own outcome in mode result: its bytes, or a plain revert", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({
        contract: ({ data }) => (data.endsWith("07") ? { revert: "0xdeadbeef" } : undefined!),
      });
      const raw = (value: bigint) =>
        Effect.map(Call.encode(echoed(value)), ({ data }) => ({ to: TOKEN, data }));
      const [fine, reverted] = yield* Call.all([yield* raw(1n), yield* raw(7n)], {
        mode: "result",
      }).pipe(node.provide);
      expectTypeOf(fine).toEqualTypeOf<Result.Result<Hex.Hex, Revert.Revert | AbiError.AbiError>>();
      assert.deepStrictEqual(fine, Result.succeed(FakeNode.word(1n)));
      // bytes declare no error: what they revert with is a revert of its own
      const failure = Result.isFailure(reverted) ? reverted.failure : undefined;
      assert.instanceOf(failure, Revert.Unknown);
      assert.deepInclude(failure, { selector: "0xdeadbeef", data: "0xdeadbeef" });
    }),
  );

  it.effect("gets the calls concurrently from a reader that has no callMany", () =>
    Effect.gen(function* () {
      const reader = FakeReader.make(({ data }) =>
        data.endsWith("07")
          ? Effect.fail(new Revert.Unknown({ selector: "0xdeadbeef", data: "0xdeadbeef" }))
          : FakeNode.word(BigInt(`0x${data.slice(-64)}`)),
      );
      const calls = [echoed(1n), echoed(7n), echoed(3n)] as const;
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

  it.effect(
    "dies, saying so, when a reader's callMany answers fewer or more than it was asked",
    () =>
      Effect.gen(function* () {
        const answering = (count: number) =>
          Call.reader({
            call: () => Effect.succeed(FakeNode.word(1n)),
            callMany: () =>
              Effect.succeed(
                Array.from({ length: count }, () => Result.succeed(FakeNode.word(1n))),
              ),
          });
        const calls = [echoed(1n), echoed(2n), echoed(3n)];
        const reads: ReadonlyArray<
          readonly [number, Effect.Effect<unknown, unknown, Call.Reader | Transport.Transport>]
        > = [
          [1, Call.all(calls)],
          [1, Call.all(calls, { mode: "result" })],
          [4, Call.all(calls)],
        ];
        for (const [count, read] of reads) {
          const exit = yield* Effect.exit(
            Effect.provide(read, answering(count)).pipe(FakeNode.make().provide),
          );
          assert.isTrue(Exit.isFailure(exit) && Cause.hasDies(exit.cause));
          const died = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;
          assert.strictEqual((died as Error).message, `callMany answered ${count} of 3`);
        }
      }),
  );

  it.effect("fails as a whole when the node fails, in either mode", () =>
    Effect.gen(function* () {
      const down = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The node cannot be reached",
      });
      const reader = FakeReader.make(() => Effect.fail(down));
      const calls = [echoed(1n), echoed(2n)];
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
      const calls = [echoed(1n), echoed(-1n), echoed(3n)] as const;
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

  it.effect(
    "dies on a Call.all among its calls, which the types refuse, before asking anyone",
    () =>
      Effect.gen(function* () {
        for (const reader of [undefined, Call.direct]) {
          const node = FakeNode.make();
          // @ts-expect-error a Call.all is no call: it has no address and no data
          void (() => Call.all({ one: echoed(1n), many: Call.all([echoed(2n)]) }));
          // @ts-expect-error one level: a list holds calls, not lists
          void (() => Call.all({ many: [[echoed(1n)]] }));
          // @ts-expect-error a Call.all is no call: it has no address and no data
          const read = Call.all([echoed(1n), Call.all([echoed(2n)])]);
          const exit = yield* Effect.exit(
            (reader === undefined ? read : Effect.provide(read, reader)).pipe(node.provide),
          );
          assert.isTrue(Exit.isFailure(exit) && Cause.hasDies(exit.cause));
          assert.lengthOf(node.requests, 0);
        }
      }),
  );

  it.effect("answers the same call asked twice with one sub-call", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const read = echoed(4n);
      // its bytes as raw data are the same call: each is given what it asks, decoded or not
      const { data } = yield* Call.encode(read);
      assert.deepStrictEqual(
        yield* Call.all([read, read, echoed(5n), read, { to: TOKEN, data }]).pipe(node.provide),
        [4n, 4n, 5n, 4n, FakeNode.word(4n)],
      );
      assert.deepStrictEqual(
        callsOf(node).map(({ calls }) => calls?.length),
        [2],
      );
    }),
  );
});
