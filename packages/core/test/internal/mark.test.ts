import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import * as Mark from "../../src/internal/mark.ts";
import { raise, raiseMore } from "../../src/tx/replace/raise.ts";
import { type Market, twice } from "../../src/signer/local/fees.ts";
import { onChain } from "../tx/kit.ts";

/** A base fee, and a tip. */
const Fee = Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 10n ** 13n }));

describe("the mark of a key in the fees", () => {
  // it is in what is stored, and in blocks: another version has to read it
  it("is made as it always was", () => {
    assert.strictEqual(Mark.of("payout-7"), 45_552n);
    assert.deepStrictEqual(
      Mark.write(Mark.of("payout-7"), { maxFeePerGas: 1n, maxPriorityFeePerGas: 0n }),
      { maxFeePerGas: 13_185_348n, maxPriorityFeePerGas: 45_552n },
    );
  });

  it.prop(
    "is read as it was written, for the least that can be more",
    [Fee, Fee, Schema.String],
    ([base, picked, key]) => {
      const mark = Mark.of(key);
      const least = 2n * base + picked;
      const fees = Mark.write(mark, { maxFeePerGas: least, maxPriorityFeePerGas: picked });
      const { maxFeePerGas: cap, maxPriorityFeePerGas: tip } = fees;
      if (least === 0n) return void assert.strictEqual(cap, 0n);
      assert.strictEqual(Mark.read(fees), mark);
      assert.isTrue(cap >= tip);
      const more = tip - picked;
      assert.isTrue(more >= 0n && more < 2n ** 16n);
      const above = cap - more - least;
      assert.isTrue(above >= 0n && above < 2n ** 24n);
      // what has it already stays as it is
      assert.deepStrictEqual(Mark.write(mark, fees), fees);
    },
  );

  it.prop(
    "is not above a limit that has room for it",
    [Fee, Fee, Fee, Schema.String],
    ([base, picked, room, key]) => {
      const mark = Mark.of(key);
      // the least cap with a mark over a base fee is the least limit there is
      const free = { maxFeePerGas: base + 1n, maxPriorityFeePerGas: 0n };
      const limit = Mark.write(mark, free).maxFeePerGas + room;
      const wanted = { maxFeePerGas: limit, maxPriorityFeePerGas: picked < limit ? picked : limit };
      const fees = Mark.write(mark, wanted, limit);
      const { maxFeePerGas: cap, maxPriorityFeePerGas: tip } = fees;
      assert.strictEqual(Mark.read(fees), mark);
      assert.isTrue(cap <= limit && cap > limit - 2n ** 24n && cap >= base);
      assert.isTrue(tip >= 0n && tip <= cap);
      const other = Mark.write((mark + 1n) % 2n ** 16n, wanted, limit);
      assert.notStrictEqual(other.maxPriorityFeePerGas, tip);
    },
  );

  it("is in no fees that somebody else picked", () => {
    const gwei = 10n ** 9n;
    for (let tip = 0n; tip < 100n; tip++) {
      for (let cap = tip; cap < tip + 50n; cap++) {
        for (const unit of [1n, gwei / 1000n, gwei / 10n, gwei]) {
          const round = { maxFeePerGas: cap * unit, maxPriorityFeePerGas: tip * unit };
          assert.isUndefined(Mark.read(round), `${tip} ${cap} ${unit}`);
        }
      }
    }
    assert.isUndefined(Mark.read({}));
    assert.isUndefined(Mark.read({ gasPrice: gwei }));
  });

  it("is not written where gas is free, nor in a gas price", () => {
    const free = { maxFeePerGas: 0n, maxPriorityFeePerGas: 0n };
    assert.strictEqual(Mark.write(7n, free), free);
    const legacy = { gasPrice: 5n };
    assert.strictEqual(Mark.write(7n, legacy), legacy);
  });

  const market = (base: bigint, tip: bigint): Market => ({
    base: Effect.succeed(base),
    tip: Effect.succeed(tip),
    price: Effect.succeed(base + tip),
    blockGas: Effect.succeed(undefined),
    rule: twice,
  });
  const sent = Mark.write(Mark.of("payout-7"), {
    maxFeePerGas: 41n * 10n ** 9n,
    maxPriorityFeePerGas: 10n ** 9n,
  });

  it.effect("stays when the payment is sped up, unless a fee is given or the limit is there", () =>
    Effect.gen(function* () {
      const node = market(10n ** 9n, 7n);
      const raised = yield* raise(sent, {}, node);
      assert.strictEqual(Mark.read(raised), Mark.of("payout-7"));
      assert.isTrue(raised.maxFeePerGas! * 10n >= sent.maxFeePerGas * 11n);
      assert.isTrue(raised.maxPriorityFeePerGas! * 10n >= sent.maxPriorityFeePerGas * 11n);
      const more = yield* raiseMore(raised, {}, node);
      assert.strictEqual(Mark.read(more!), Mark.of("payout-7"));

      const given = { maxFeePerGas: 10n ** 11n, maxPriorityFeePerGas: 10n ** 10n };
      assert.deepStrictEqual(yield* raise(sent, { fees: given }, node), given);
      const limit = raised.maxFeePerGas! - 1n;
      const under = yield* raise(sent, { maxGasPrice: limit }, node);
      assert.isTrue(under.maxFeePerGas! <= limit);
      assert.strictEqual(Mark.read(under), Mark.of("payout-7"));
      assert.isTrue(under.maxFeePerGas! * 10n >= sent.maxFeePerGas * 11n);
      // the least a node takes is the limit: no other cap is under it
      const least = (sent.maxFeePerGas * 11n + 9n) / 10n;
      const last = yield* raise(sent, { maxGasPrice: least }, node);
      assert.strictEqual(last.maxFeePerGas, least);
    }).pipe(onChain(1)),
  );
});
