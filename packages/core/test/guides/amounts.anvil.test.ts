import { assert, describe, it } from "@effect/vitest";
import {
  BigDecimal,
  Effect,
  Option,
  Result,
  Schema,
  SchemaIssue,
  SchemaTransformation,
} from "effect";
import { type Address, Amount, Call, Erc20, Signer, Tx } from "../../src/index.ts";
import { AnvilNode } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly, sendNow, setup } from "../tx/kit.ts";

// The program of `guides/amounts`, run as the page has it. Only what surrounds it differs: the
// node is the one of the harness with Multicall3 put where a real chain has it, the key is
// anvil's first, and the token is the fixture, which has 18 decimals where USDC has 6.

// --- the page ---------------------------------------------------------------------------------

const pay = (token: Address.Address, to: Address.Address, typed: string) =>
  Effect.gen(function* () {
    const me = yield* Signer.address;
    // One request: how many decimals the token has, and what you hold.
    const { decimals, balance } = yield* Call.all({
      decimals: Erc20(token).decimals(),
      balance: Erc20(token).balanceOf(me),
    });
    // "1.5" at 6 decimals is 1500000n
    const amount = yield* Amount.parse(typed, decimals);
    if (amount > balance) {
      return `You only hold ${Amount.format(balance, decimals, { digits: 4 })}`;
    }
    const { blockNumber } = yield* Erc20(token).transfer(to, amount).pipe(Tx.send);
    return `Sent ${Amount.format(amount, decimals)} in block ${blockNumber}`;
  });

const Usdc = Schema.String.pipe(
  Schema.decodeTo(
    Schema.BigInt,
    SchemaTransformation.transformEffect({
      decode: (text: string) =>
        Effect.mapError(
          Amount.parse(text, 6),
          ({ message }) => new SchemaIssue.InvalidValue({ message }, text),
        ),
      encode: (units: bigint) => Effect.succeed(Amount.format(units, 6)),
    }),
  ),
);

// --- what surrounds it ------------------------------------------------------------------------

describe("guides/amounts", () => {
  it("the table of what a person types", () => {
    const answer = (typed: string) =>
      Result.match(Amount.parseResult(typed, 6), {
        onSuccess: (units) => units,
        onFailure: ({ reason }) => reason._tag,
      });
    for (const typed of ["1.5", " 1.5 ", "1.50"]) assert.strictEqual(answer(typed), 1_500_000n);
    assert.strictEqual(answer("1."), 1_000_000n);
    assert.strictEqual(answer(".5"), 500_000n);
    for (const typed of ["", "  "]) assert.strictEqual(answer(typed), "Empty");
    for (const typed of ["abc", "1,5", "1e6", "0x10"]) {
      assert.strictEqual(answer(typed), "NotANumber");
    }
    assert.strictEqual(answer("-1"), "Negative");
    assert.strictEqual(answer("1.1234567"), "TooManyDecimals");
  });

  it.effect("the Schema reads and writes the amount, and fails with the message of the field", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Schema.decodeEffect(Usdc)("1.5"), 1_500_000n);
      assert.strictEqual(yield* Schema.encodeEffect(Usdc)(1_500_000n), "1.5");
      const error = yield* Effect.flip(Schema.decodeEffect(Usdc)("1.1234567"));
      assert.include(error.message, "Expected 6 decimals at most, got 1.1234567");
    }),
  );

  it("the numbers of the page", () => {
    assert.strictEqual(Amount.format(1_239_000n, 6), "1.239");
    assert.strictEqual(Amount.format(1_239_000n, 6, { digits: 2 }), "1.23");
    assert.strictEqual(Amount.format(1n, 18), "0.000000000000000001");
    const english = new Intl.NumberFormat("en", {
      maximumFractionDigits: 4,
      roundingMode: "trunc",
    });
    assert.strictEqual(english.format(Amount.format(1_234_567_891_000n, 6)), "1,234,567.891");
    assert.strictEqual(english.format(Amount.format(1_999_999n, 6)), "1.9999");
    const german = new Intl.NumberFormat("de", { maximumFractionDigits: 18 });
    const read = Result.getOrThrow(Amount.parseResult("1.234", 6));
    assert.strictEqual(german.format(Amount.format(read, 6)), "1,234");
    const inDollars = (wei: bigint, price: bigint) =>
      Amount.format(wei * price, 18 + 8, { digits: 2 });
    assert.strictEqual(inDollars(1_500_000_000_000_000_000n, 251_234_000_000n), "3768.51");
    const price = (usdc: bigint, weth: bigint) =>
      BigDecimal.divide(BigDecimal.make(usdc, 6), BigDecimal.make(weth, 18)).pipe(
        Option.map((price) => BigDecimal.round(price, { scale: 2, mode: "floor" })),
        Option.map(BigDecimal.format),
      );
    assert.deepStrictEqual(price(5_024_680_000n, 2n * Amount.ether), Option.some("2512.34"));
    assert.deepStrictEqual(price(1n, 0n), Option.none());
    assert.strictEqual(BigDecimal.format(BigDecimal.make(1n, 18)), "1e-18");
  });
});

anvil("guides/amounts", (it) => {
  it.effect('"1.5" typed by a person sent as units, and shown back', () =>
    Effect.gen(function* () {
      yield* AnvilNode.placeMulticall3();
      const { alice, bob, token } = yield* setup;
      // the fixture has 18 decimals: one and a half token, less the thousand units of the setup
      yield* sendNow(alice, Token(token).mint(alice, 15n * 10n ** 17n - 1000n));
      const counting = Counting.make();
      const text = yield* pay(token, bob, "1.5").pipe(counting.provide);
      assert.match(text, /^Sent 1\.5 in block \d+$/);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 15n * 10n ** 17n);
      // the two reads are one request
      assert.strictEqual(counting.count("eth_call"), 1);
      assert.strictEqual(yield* pay(token, bob, "1.5"), "You only hold 0");
      const refused = yield* Effect.flip(pay(token, bob, "0.0000000000000000001"));
      assert.strictEqual(refused._tag, "AmountError");
    }).pipe(Effect.provide(Alice), quickly),
  );
});
