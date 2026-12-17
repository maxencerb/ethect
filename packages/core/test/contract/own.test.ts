/**
 * A type of one's own that fails, `Abi.mapOrFail`, in what a contract is made of: its error is
 * in the failure channel next to `AbiError`, from a function, a read and a filter of events.
 * Where a failure to decode means "not this one", a log or revert data, it is read as such.
 */
import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Cause, Data, Effect, Exit, Result } from "effect";
import {
  Abi,
  type AbiError,
  type Address,
  Call,
  Err,
  Ev,
  Fn,
  type Hex,
  Revert,
  type Transport,
  Tx,
  type _,
} from "../../src/index.ts";
import * as FakeReader from "../call/fakeReader.ts";

class OverHundred extends Data.TaggedError("OverHundred")<{ readonly value: number }> {}

/** A share of a hundred, stored as a whole number of them. */
const Percent = Abi.uint8.pipe(
  Abi.mapOrFail({
    decode: (value: number) =>
      value > 100 ? Result.fail(new OverHundred({ value })) : Result.succeed(value / 100),
    encode: (share: number) =>
      share > 1
        ? Result.fail(new OverHundred({ value: Math.round(share * 100) }))
        : Result.succeed(Math.round(share * 100)),
  }),
);

const quote = Fn.view<[fee: _]>()("quote", { inputs: [Percent], output: Percent });
const setFee = Fn.nonpayable<[fee: _]>()("setFee", { inputs: [Percent] });
const owner = Fn.view()("owner", { inputs: [], output: Abi.address });

const POOL = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;
const word = (digits: string) => `0x${digits.padStart(64, "0")}` as Hex.Hex;

describe("a function of a type of one's own", () => {
  it.effect("fails to encode with the type's error, caught by its tag", () =>
    Effect.gen(function* () {
      expectTypeOf(Fn.encode(quote(1.2))).toEqualTypeOf<
        Effect.Effect<Hex.Hex, AbiError.AbiError | OverHundred>
      >();
      assert.deepStrictEqual(
        yield* Effect.flip(Fn.encode(quote(1.2))),
        new OverHundred({ value: 120 }),
      );
      const caught = yield* Fn.encode(quote(2)).pipe(
        Effect.catchTag("OverHundred", (error) => Effect.succeed(error.value)),
      );
      assert.strictEqual(caught, 200);
      assert.strictEqual((yield* Fn.encode(quote(0.3))).slice(-2), "1e");
      // a function of the types of Abi fails with nothing more
      expectTypeOf(Fn.encode(owner())).toEqualTypeOf<Effect.Effect<Hex.Hex, AbiError.AbiError>>();
    }),
  );

  it.effect("fails to decode with it", () =>
    Effect.gen(function* () {
      expectTypeOf(Fn.decode(quote, "0x")).toEqualTypeOf<
        Effect.Effect<number, AbiError.AbiError | OverHundred>
      >();
      assert.strictEqual(yield* Fn.decode(quote, word("32")), 0.5);
      assert.deepStrictEqual(
        yield* Effect.flip(Fn.decode(quote, word("c8"))),
        new OverHundred({ value: 200 }),
      );
    }),
  );

  it.effect("a read fails with it, encoding the call or decoding what it returns", () =>
    Effect.gen(function* () {
      const reader = FakeReader.make(() => word("96"));
      const read = quote(0.5).at(POOL);
      expectTypeOf<
        Effect.Effect<
          Effect.Success<typeof read>,
          Effect.Error<typeof read>,
          Effect.Services<typeof read>
        >
      >().toEqualTypeOf<
        Effect.Effect<number, OverHundred | Call.Error, Transport.Transport | Call.Reader>
      >();
      const decoding = yield* Effect.flip(reader.provide(read));
      assert.deepStrictEqual(decoding, new OverHundred({ value: 150 }));
      const encoding = yield* Effect.flip(reader.provide(quote(3).at(POOL)));
      assert.deepStrictEqual(encoding, new OverHundred({ value: 300 }));
      // the call that does not encode is never asked
      assert.lengthOf(reader.requests, 1);
      const caught = yield* reader.provide(
        quote(0.5)
          .at(POOL)
          .pipe(Effect.catchTag("OverHundred", () => Effect.succeed(-1))),
      );
      assert.strictEqual(caught, -1);
    }),
  );

  it.effect("reads together fail with it, or give it as the outcome of its call", () =>
    Effect.gen(function* () {
      const reader = FakeReader.make((request) =>
        request.data.startsWith(quote.selector) ? word("96") : word("aa"),
      );
      const reads = [
        { to: POOL, data: quote(0.5) },
        { to: POOL, data: owner() },
      ] as const;
      const failure = yield* Effect.flip(reader.provide(Call.all(reads)));
      assert.deepStrictEqual(failure, new OverHundred({ value: 150 }));
      const [quoted, owned] = yield* reader.provide(Call.all(reads, { mode: "result" }));
      expectTypeOf(quoted).toEqualTypeOf<
        Result.Result<number, OverHundred | Revert.Revert | AbiError.AbiError>
      >();
      assert.deepStrictEqual(quoted, Result.fail(new OverHundred({ value: 150 })));
      assert.isTrue(Result.isSuccess(owned));
    }),
  );

  it("sending and simulating say it among what they fail with", () => {
    const call = { to: POOL, data: setFee(0.5) };
    type Failing<T> = T extends Effect.Effect<any, infer E, any> ? E : never;
    expectTypeOf<OverHundred>().toExtend<Failing<ReturnType<typeof Tx.send<typeof call>>>>();
    expectTypeOf<OverHundred>().toExtend<
      Failing<ReturnType<typeof Tx.simulate<readonly [typeof call]>>>
    >();
    expectTypeOf<OverHundred>().toExtend<
      Failing<ReturnType<typeof Tx.submit<readonly [typeof call]>>>
    >();
    // a step holds it, for what submits it
    expectTypeOf<
      Effect.Success<ReturnType<typeof Tx.plan<readonly [typeof call]>>>
    >().toEqualTypeOf<ReadonlyArray<Tx.Step<never, OverHundred>>>();
  });

  it.effect("a map that throws is a defect of the effect, never thrown by the function", () =>
    Effect.gen(function* () {
      const Throwing = Abi.uint256.pipe(
        Abi.map({
          decode: (value: bigint): bigint => value,
          encode: (): bigint => {
            throw new Error("no");
          },
        }),
      );
      const fn = Fn.view<[amount: _]>()("take", { inputs: [Throwing] });
      const exit = yield* Effect.exit(Fn.encode(fn(1n)));
      assert.isTrue(Exit.isFailure(exit) && Cause.hasDies(exit.cause));
    }),
  );
});

describe("an error or an event of a type of one's own", () => {
  class FeeTooHigh extends Err.make("FeeTooHigh", { fee: Percent }) {}
  class FeeSet extends Ev.make("FeeSet", { fee: Abi.indexed(Percent), by: Abi.address }) {}

  it("revert data its type refuses is no such error: it is a plain revert", () => {
    const data = `${FeeTooHigh.selector}${word("c8").slice(2)}` as Hex.Hex;
    assert.instanceOf(Err.decode([FeeTooHigh], data), Revert.Unknown);
    const fine = Err.decode(
      [FeeTooHigh],
      `${FeeTooHigh.selector}${word("19").slice(2)}` as Hex.Hex,
    );
    assert.instanceOf(fine, FeeTooHigh);
    assert.strictEqual((fine as FeeTooHigh).fee, 0.25);
  });

  it("a log its type refuses is none of the events: it is left out", () => {
    const log = (fee: string) => ({
      address: POOL,
      topics: [FeeSet.topic, word(fee)],
      data: word("aa"),
      blockHash: word("1"),
      blockNumber: "0x1",
      transactionHash: word("2"),
      transactionIndex: "0x0",
      logIndex: "0x0",
      removed: false,
    });
    const events = Ev.decode(FeeSet, [log("c8"), log("19")] as never);
    assert.lengthOf(events, 1);
    assert.strictEqual(events[0]!.fee, 0.25);
  });

  it.effect("a filter fails with it, before any node is asked", () =>
    Effect.gen(function* () {
      expectTypeOf(Ev.logs(FeeSet, { args: { fee: 2 } })).toEqualTypeOf<
        Effect.Effect<
          ReadonlyArray<FeeSet>,
          Transport.Error | AbiError.AbiError | OverHundred,
          Transport.Transport
        >
      >();
      const reader = FakeReader.make(() => "0x");
      const failure = yield* Effect.flip(reader.provide(Ev.logs(FeeSet, { args: { fee: 2 } })));
      assert.deepStrictEqual(failure, new OverHundred({ value: 200 }));
    }),
  );
});
