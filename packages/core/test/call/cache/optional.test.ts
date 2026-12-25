import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Duration, Effect, Exit, Option, Result } from "effect";
import { TestClock } from "effect/testing";
import {
  Abi,
  Call,
  Erc20,
  Fn,
  Revert,
  type Transport,
  TransportError,
} from "../../../src/index.ts";
import { TypeId } from "../../../src/contract/internal/function.ts";
import { register } from "../../../src/internal/chain.ts";
import { chain, multicall3 } from "../../harness/chains.ts";
import { callsOf } from "../aggregates.ts";
import * as FakeNode from "../fakeNode.ts";
import { TOKEN } from "../reads.ts";

type Node = ReturnType<typeof FakeNode.make>;

/** How many calls the node ran, in all. */
const ran = (node: Node) => callsOf(node).reduce((sum, { calls }) => sum + (calls?.length ?? 1), 0);

/** The argument at which the contract reverts with no data, as one without the function does. */
const MISSING = 0n;
/** The argument at which it answers no bytes, as an address with no code does. */
const NOTHING = 1n;
/** The argument at which it reverts with data: a failure of the function. */
const FAILS = 2n;
const DATA = "0xdeadbeef";

/** A node whose contract returns its argument, but at the three above. */
const node = (options: { readonly onChain?: boolean } = {}) => {
  const made = FakeNode.make({
    contract: ({ data }) => {
      const value = BigInt(`0x${data.slice(-64)}`);
      return value === MISSING
        ? { revert: "0x" }
        : value === NOTHING
          ? "0x"
          : value === FAILS
            ? { revert: DATA }
            : FakeNode.word(value);
    },
  });
  if (options.onChain) register(made.transport, chain(10, { contracts: multicall3(0n) }));
  return made;
};

/** A function that returns its argument, under the rule given: a definition of its own each time. */
const echo = (cache?: Fn.Cache<bigint, Fn.Failure<never>>) =>
  Fn.view<[value: bigint]>()("echo", {
    inputs: [Abi.uint256],
    outputs: Abi.uint256,
    ...(cache !== undefined && { cache }),
  });

const twice = <A, E, R>(read: Effect.Effect<A, E, R>) =>
  Effect.all([read, read], { concurrency: 1 });

describe("Fn.optional", () => {
  it.effect("gives None for a revert with no data and for no bytes, Some for an answer", () =>
    Effect.gen(function* () {
      const fake = node();
      const optional = Fn.optional(echo());
      assert.deepStrictEqual(yield* optional(MISSING).at(TOKEN).pipe(fake.provide), Option.none());
      assert.deepStrictEqual(yield* optional(NOTHING).at(TOKEN).pipe(fake.provide), Option.none());
      assert.deepStrictEqual(yield* optional(7n).at(TOKEN).pipe(fake.provide), Option.some(7n));
      // the function as it was fails on both
      const plain = yield* Effect.flip(echo()(MISSING).at(TOKEN)).pipe(fake.provide);
      assert.instanceOf(plain, Revert.Unknown);
    }),
  );

  it.effect("still fails on a revert with data: the function's failure", () =>
    Effect.gen(function* () {
      const fake = node();
      const failed = yield* Effect.flip(Fn.optional(echo())(FAILS).at(TOKEN)).pipe(fake.provide);
      assert.instanceOf(failed, Revert.Unknown);
      assert.strictEqual((failed as Revert.Unknown).data, DATA);
    }),
  );

  it.effect("reads the same in Call.all, and in mode: result", () =>
    Effect.gen(function* () {
      const fake = node();
      const optional = Fn.optional(echo());
      const all = yield* Call.all([optional(MISSING).at(TOKEN), optional(5n).at(TOKEN)]).pipe(
        fake.provide,
      );
      assert.deepStrictEqual(all, [Option.none(), Option.some(5n)]);
      const results = yield* Call.all(
        [optional(NOTHING).at(TOKEN), optional(FAILS).at(TOKEN), optional(6n).at(TOKEN)],
        { mode: "result" },
      ).pipe(fake.provide);
      assert.deepStrictEqual(results[0], Result.succeed(Option.none()));
      assert.isTrue(Result.isFailure(results[1]));
      assert.deepStrictEqual(results[2], Result.succeed(Option.some(6n)));
      // the three in one request
      assert.deepStrictEqual(
        callsOf(fake)
          .slice(-1)
          .map(({ calls }) => calls?.length),
        [3],
      );
    }),
  );

  it.effect("keeps the rules of the function, in a memory of its own", () =>
    Effect.gen(function* () {
      const fake = node();
      const kept = echo({ timeToLive: "Infinity" });
      const optional = Fn.optional(kept);
      assert.notStrictEqual(optional[TypeId].rules, kept[TypeId].rules);
      assert.deepStrictEqual(optional[TypeId].rules.cache, kept[TypeId].rules.cache);
      yield* twice(optional(7n).at(TOKEN)).pipe(fake.provide);
      // kept apart from the function's: asked again for it
      yield* twice(kept(7n).at(TOKEN)).pipe(fake.provide);
      assert.strictEqual(ran(fake), 2);
    }),
  );

  it.effect("under a duration, keeps a Some and never a None", () =>
    Effect.gen(function* () {
      const fake = node();
      const optional = Fn.optional(echo({ timeToLive: "1 hour" }));
      yield* twice(optional(7n).at(TOKEN)).pipe(fake.provide);
      assert.strictEqual(ran(fake), 1);
      // an address with no code yet answers nothing: asked again
      yield* twice(optional(NOTHING).at(TOKEN)).pipe(fake.provide);
      yield* twice(optional(MISSING).at(TOKEN)).pipe(fake.provide);
      assert.strictEqual(ran(fake), 5);
      // "Infinity" too, whose key has no block
      const forever = Fn.optional(echo({ timeToLive: "Infinity" }));
      yield* twice(forever(MISSING).at(TOKEN)).pipe(fake.provide);
      yield* twice(forever(8n).at(TOKEN)).pipe(fake.provide);
      yield* forever(8n).at(TOKEN).pipe(Call.block(3n), fake.provide);
      assert.strictEqual(ran(fake), 8);
    }),
  );

  it.effect("at a block hash, keeps a Some for good and a None by the rule", () =>
    Effect.gen(function* () {
      const fake = node();
      const atHash = Call.block({ blockHash: fake.chain.at(3).hash });
      // no rule, and a duration: a Some for good, a None asked again
      for (const optional of [Fn.optional(echo()), Fn.optional(echo({ timeToLive: "1 hour" }))]) {
        const before = ran(fake);
        yield* twice(optional(7n).at(TOKEN).pipe(atHash)).pipe(fake.provide);
        yield* twice(optional(MISSING).at(TOKEN).pipe(atHash)).pipe(fake.provide);
        yield* twice(optional(NOTHING).at(TOKEN).pipe(atHash)).pipe(fake.provide);
        assert.strictEqual(ran(fake) - before, 5);
      }
      // a function rule that keeps a None: kept, at a hash as at a number
      const kept = Fn.rules(Fn.optional(echo()), { cache: { timeToLive: () => "1 hour" } });
      const before = ran(fake);
      yield* twice(kept(MISSING).at(TOKEN).pipe(atHash)).pipe(fake.provide);
      yield* twice(kept(7n).at(TOKEN).pipe(atHash)).pipe(fake.provide);
      assert.strictEqual(ran(fake) - before, 2);
      // the Some for good there, the None for its hour
      yield* TestClock.adjust("1 hour");
      yield* kept(MISSING).at(TOKEN).pipe(atHash, fake.provide);
      yield* kept(7n).at(TOKEN).pipe(atHash, fake.provide);
      assert.strictEqual(ran(fake) - before, 3);
    }),
  );

  it.effect("fails when the node fails: never a None", () =>
    Effect.gen(function* () {
      const down = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The node cannot be reached",
      });
      const failing = FakeNode.make({ before: () => Effect.fail(down) });
      const optional = Fn.optional(echo({ timeToLive: "1 hour" }));
      const failed = yield* Effect.flip(optional(MISSING).at(TOKEN)).pipe(failing.provide);
      assert.strictEqual(failed, down);
      const all = yield* Effect.flip(Call.all([optional(MISSING).at(TOKEN)])).pipe(failing.provide);
      assert.strictEqual(all, down);
    }),
  );

  it.effect("under a function rule, keeps what it says for both: the page's symbolOf", () =>
    Effect.gen(function* () {
      const fake = node();
      const symbolOf = Fn.rules(Fn.optional(echo()), {
        cache: {
          timeToLive: (exit) =>
            Exit.isSuccess(exit) && Option.isSome(exit.value) ? "Infinity" : "1 hour",
        },
      });
      yield* twice(symbolOf(MISSING).at(TOKEN)).pipe(fake.provide);
      yield* twice(symbolOf(7n).at(TOKEN)).pipe(fake.provide);
      assert.strictEqual(ran(fake), 2);
      // the None for an hour, the Some for good
      yield* TestClock.adjust("1 hour");
      yield* symbolOf(MISSING).at(TOKEN).pipe(fake.provide);
      yield* symbolOf(7n).at(TOKEN).pipe(fake.provide);
      assert.strictEqual(ran(fake), 3);
    }),
  );

  it.effect("keeps a None in a store as 0x, and reads it back as one", () =>
    Effect.gen(function* () {
      const fake = node({ onChain: true });
      const entries = new Map<string, string>();
      const written: Array<readonly [string, string, Duration.Duration]> = [];
      const store: Call.Store = {
        get: (key) => Effect.sync(() => entries.get(key)),
        set: (key, value, timeToLive) =>
          Effect.sync(() => {
            written.push([key, value, timeToLive]);
            entries.set(key, value);
          }),
      };
      const optional = Fn.rules(Fn.optional(echo()), {
        cache: { timeToLive: (exit) => (Exit.isSuccess(exit) ? "1 hour" : 0) },
      });
      const layer = Call.caching({ store: Effect.succeed(store) });
      const read = (value: bigint) =>
        optional(value).at(TOKEN).pipe(Effect.provide(layer), fake.provide);
      assert.deepStrictEqual(yield* read(MISSING), Option.none());
      assert.deepStrictEqual(yield* read(9n), Option.some(9n));
      assert.deepStrictEqual(
        written.map(([, value, time]) => [value, time]),
        [
          ["0:0x", Duration.hours(1)],
          [`0:${FakeNode.word(9n)}`, Duration.hours(1)],
        ],
      );
      // another memory finds both in the store: the node is not asked
      const other = Call.caching({ store: Effect.succeed(store) });
      const again = (value: bigint) =>
        optional(value).at(TOKEN).pipe(Effect.provide(other), fake.provide);
      assert.deepStrictEqual(yield* again(MISSING), Option.none());
      assert.deepStrictEqual(yield* again(9n), Option.some(9n));
      assert.strictEqual(ran(fake), 2);
      // a duration writes no None to the store
      written.length = 0;
      const hour = Fn.optional(echo({ timeToLive: "1 hour" }));
      yield* hour(MISSING).at(TOKEN).pipe(Effect.provide(layer), fake.provide);
      yield* hour(4n).at(TOKEN).pipe(Effect.provide(layer), fake.provide);
      assert.deepStrictEqual(
        written.map(([, value]) => value),
        [`0:${FakeNode.word(4n)}`],
      );
    }),
  );

  it.effect("is read past the cache as through it", () =>
    Effect.gen(function* () {
      const fake = node();
      const optional = Fn.optional(echo({ timeToLive: "1 hour" }));
      const off = (read: Effect.Effect<unknown, unknown, Transport.Transport | Call.Reader>) =>
        read.pipe(Effect.provide(Call.caching(false)), fake.provide);
      assert.deepStrictEqual(yield* off(optional(MISSING).at(TOKEN)), Option.none());
      assert.deepStrictEqual(yield* off(optional(NOTHING).at(TOKEN)), Option.none());
      assert.deepStrictEqual(yield* off(optional(3n).at(TOKEN)), Option.some(3n));
      assert.deepStrictEqual(
        yield* optional(MISSING).at(TOKEN).pipe(Call.uncached, fake.provide),
        Option.none(),
      );
      // and as bytes a program has
      assert.deepStrictEqual(yield* Fn.decodeOutput(optional, "0x"), Option.none());
    }),
  );

  it("is typed by an Option of the answer, and refused on a function that writes", () => {
    const symbolOf = Fn.optional(Erc20.symbol);
    expectTypeOf(symbolOf).toEqualTypeOf<
      Fn.Fn<"symbol", [], Option.Option<string>, never, "view", never>
    >();
    expectTypeOf(symbolOf().at(TOKEN)).toEqualTypeOf<Call.Read<Option.Option<string>>>();
    // @ts-expect-error a function that writes is sent: nothing is read of it
    Fn.optional(Erc20.transfer);
  });
});
