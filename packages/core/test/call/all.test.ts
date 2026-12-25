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

  it.effect("reads one row per token: a list of records, in one eth_call", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const rows = [1n, 2n].map((n) => ({ symbol: echoed(n), units: echoed(n * 10n) }));
      const read = yield* Call.all(rows).pipe(node.provide);
      expectTypeOf(read).toEqualTypeOf<
        ReadonlyArray<{ readonly symbol: bigint; readonly units: bigint }>
      >();
      assert.deepStrictEqual(read, [
        { symbol: 1n, units: 10n },
        { symbol: 2n, units: 20n },
      ]);
      assert.deepStrictEqual(
        callsOf(node).map(({ calls }) => calls?.length),
        [4],
      );
    }),
  );

  it.effect("gives each call of a record its outcome in mode result, in its place", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const read = yield* Call.all(
        { one: echoed(1n), many: [echoed(-1n), echoed(2n)], none: [], row: { three: echoed(3n) } },
        { mode: "result" },
      ).pipe(node.provide);
      type Outcome = Result.Result<bigint, Revert.Revert | AbiError.AbiError>;
      expectTypeOf(read).toEqualTypeOf<{
        readonly one: Outcome;
        readonly many: readonly [Outcome, Outcome];
        readonly none: readonly [];
        readonly row: { readonly three: Outcome };
      }>();
      const [refused, two] = read.many;
      assert.deepStrictEqual(
        { ...read, many: [two] },
        {
          one: Result.succeed(1n),
          many: [Result.succeed(2n)],
          none: [],
          row: { three: Result.succeed(3n) },
        },
      );
      assert.strictEqual(Result.isFailure(refused) && refused.failure._tag, "AbiError");
    }),
  );

  it.effect("tells a record with the keys `to` and `data` from raw bytes", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const { data } = yield* Call.encode(echoed(5n));
      const read = yield* Call.all({
        record: { to: echoed(1n), data: echoed(2n) },
        raw: { to: TOKEN, data },
        // the code of a deployment, which is at no address
        code: { data },
      }).pipe(node.provide);
      expectTypeOf(read).toEqualTypeOf<{
        readonly record: { readonly to: bigint; readonly data: bigint };
        readonly raw: Hex.Hex;
        readonly code: Hex.Hex;
      }>();
      assert.deepStrictEqual(read, {
        record: { to: 1n, data: 2n },
        raw: FakeNode.word(5n),
        code: FakeNode.word(5n),
      });
    }),
  );

  it.effect("gives any nesting the shape it was given", () => {
    type Shape = bigint | ReadonlyArray<Shape> | { readonly [key: string]: Shape };
    /** A shape of numbers, each another one, made from a seed. */
    const grow = (random: () => number, depth: number, next: () => bigint): Shape => {
      const kind = depth === 0 ? 0 : random() % 3;
      if (kind === 0) return next();
      const inner = Array.from({ length: random() % 4 }, () => grow(random, depth - 1, next));
      // keys an object puts first, and one that names its prototype
      const keys = ["b", "7", "__proto__", "a"];
      return kind === 1
        ? inner
        : Object.fromEntries(inner.map((shape, index) => [keys[index], shape]));
    };
    const asked = (shape: Shape): Call.View<bigint> | Call.Calls =>
      typeof shape === "bigint"
        ? echoed(shape)
        : Array.isArray(shape)
          ? shape.map(asked)
          : Object.fromEntries(Object.entries(shape).map(([key, inner]) => [key, asked(inner)]));
    return Effect.gen(function* () {
      const node = FakeNode.make();
      for (let seed = 1; seed <= 200; seed++) {
        let state = seed;
        const random = () => (state = (state * 48271) % 2147483647) >> 4;
        let count = 0n;
        const shape = grow(random, 4, () => ++count);
        const read = yield* Call.all([asked(shape)]).pipe(node.provide);
        assert.deepStrictEqual(read, [shape], `seed ${seed}`);
      }
    });
  });

  it.effect("answers what was asked, whatever becomes of the list meanwhile", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const queue = [echoed(1n), echoed(2n)];
      const rows = [echoed(3n)];
      const reads = {
        values: Call.all(queue),
        outcomes: Call.all(queue, { mode: "result" }),
        rows: Call.all({ rows, z: echoed(4n) }),
      };
      queue.length = 0;
      rows.unshift(echoed(9n));
      const read = yield* Effect.all(reads).pipe(node.provide);
      assert.deepStrictEqual(read, {
        values: [1n, 2n],
        outcomes: [Result.succeed(1n), Result.succeed(2n)],
        rows: { rows: [3n], z: 4n },
      });
    }),
  );

  it.effect("asks nothing for `undefined`, and gives it back in its place, in both modes", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const none = undefined as Call.Read<bigint> | undefined;
      const calls = { one: echoed(1n), none, rows: [none, echoed(2n)] };
      const read = Effect.all([Call.all(calls), Call.all(calls, { mode: "result" })]);
      const [values, outcomes] = yield* read.pipe(node.provide);
      assert.deepStrictEqual(values, { one: 1n, none: undefined, rows: [undefined, 2n] });
      assert.deepStrictEqual(outcomes, {
        one: Result.succeed(1n),
        none: undefined,
        rows: [undefined, Result.succeed(2n)],
      });
      assert.strictEqual(callsOf(node)[0]!.calls?.length, 2);
      const sent = node.requests.length;
      assert.deepStrictEqual(yield* Call.all([none]).pipe(node.provide), [undefined]);
      assert.lengthOf(node.requests, sent);
    }),
  );

  it.effect("reads the entries of a list, and not a key the program put on it", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const rows: ReadonlyArray<Call.Read<bigint>> = Object.assign(
        [echo(1n).at(TOKEN), echo(2n).at(TOKEN)],
        { total: echoed(3n) },
      );
      const read = yield* Call.all({ rows, z: echoed(4n) }).pipe(node.provide);
      assert.deepStrictEqual(read, { rows: [1n, 2n], z: 4n });
    }),
  );

  it.effect("fails with the first call that failed, in the order they are written", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({
        contract: ({ data }) =>
          data.endsWith("07") || data.endsWith("08")
            ? { revert: `0x000000${data.slice(-2)}` }
            : undefined!,
      });
      const failure = yield* Effect.flip(
        Call.all([echoed(1n), { deep: [{ first: echoed(8n) }] }, echoed(7n)]).pipe(node.provide),
      );
      assert.deepInclude(failure, { _tag: "RevertUnknown", selector: "0x00000008" });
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

  it.effect("dies on what is no call, which the types refuse, and says where it is", () =>
    Effect.gen(function* () {
      const many = Call.all([echoed(2n)]);
      // @ts-expect-error a Call.all is no call
      const among = Call.all([echoed(1n), many]);
      // @ts-expect-error at any depth
      const deep = Call.all({ rows: [{ many }] });
      // @ts-expect-error nor is another effect
      const effect = Call.all({ one: echoed(1n), two: Effect.succeed(2n) });
      // @ts-expect-error a function that gives a call is not one
      const uncalled = Call.all([{ symbol: () => echoed(1n) }]);
      // @ts-expect-error `undefined` alone is let through: `null` is no call
      const missing = Call.all({ one: null });
      // @ts-expect-error nor is `false`
      const off = Call.all([false]);
      // @ts-expect-error and there is something to read
      const nothing = Call.all(undefined);
      // what has no key of its own: read as a record, it would give nothing, and say nothing
      // @ts-expect-error a Map is no record
      const map = Call.all([new Map([["one", echoed(1n)]])]);
      // @ts-expect-error nor is a promise
      const promise = Call.all({ one: Promise.resolve(echoed(1n)) });
      const reads: ReadonlyArray<
        readonly [string, Effect.Effect<unknown, unknown, Call.Reader | Transport.Transport>]
      > = [
        ["calls[1]", among],
        ["calls.rows[0].many", deep],
        ["calls.two", effect],
        ["calls[0].symbol", uncalled],
        ["calls.one", missing],
        ["calls[0]", off],
        ["calls", nothing],
        ["calls[0]", map],
        ["calls.one", promise],
      ];
      for (const [where, read] of reads) {
        const node = FakeNode.make();
        const exit = yield* Effect.exit(read.pipe(node.provide));
        assert.isTrue(Exit.isFailure(exit) && Cause.hasDies(exit.cause));
        const died = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;
        assert.strictEqual(
          (died as Error).message,
          `Call.all takes calls that read, and lists and records of them: ${where} is none of these. Run another effect beside it, with Effect.all`,
        );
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
