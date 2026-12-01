import { assert, describe, it } from "@effect/vitest";
import { BigDecimal, Effect, Option } from "effect";
import { Abi, type Address, Call, Signer, Tx } from "../../src/index.ts";
import { AnvilNode } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly, sendNow, setup } from "../tx/kit.ts";

// The program of `guides/amounts`, run as the page has it. Only what surrounds it differs: the
// node is the one of the harness with Multicall3 put where a real chain has it, the key is
// anvil's first, and the token is the fixture, which has 18 decimals where USDC has 6. The two
// helpers are also run alone, at 6 decimals.

// --- the page ---------------------------------------------------------------------------------

const Erc20 = Abi.parse([
  "function decimals() view returns (uint8)",
  "function balanceOf(address owner) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
]);

// Units to text: 1500000n at 6 decimals is "1.5". Four digits at most, never rounded up.
const show = (units: bigint, decimals: number) =>
  BigDecimal.format(
    BigDecimal.round(BigDecimal.make(units, decimals), { scale: 4, mode: "floor" }),
  );

// Text to units: "1.5" at 6 decimals is 1500000n. Nothing when it is no amount of the token.
const parse = (text: string, decimals: number) => {
  const amount = Option.getOrUndefined(BigDecimal.fromString(text.trim()));
  if (amount === undefined || text.trim() === "") return undefined; // not a number
  if (BigDecimal.isNegative(amount)) return undefined;
  if (BigDecimal.normalize(amount).scale > decimals) return undefined; // too many decimals
  return BigDecimal.scale(amount, decimals).value;
};

const pay = (token: Address.Address, to: Address.Address, typed: string) =>
  Effect.gen(function* () {
    const usdc = Erc20.at(token);
    const me = yield* Signer.address;
    // One request: how many decimals the token has, and what you hold.
    const { decimals, balance } = yield* Call.all({
      decimals: usdc.decimals(),
      balance: usdc.balanceOf(me),
    });
    const amount = parse(typed, decimals);
    if (amount === undefined) return `"${typed}" is not an amount of this token`;
    if (amount > balance) return `You hold ${show(balance, decimals)} only`;
    const { blockNumber } = yield* Tx.send(usdc.transfer(to, amount));
    return `Sent ${show(amount, decimals)} of ${show(balance, decimals)} in block ${blockNumber}`;
  });

// --- what surrounds it ------------------------------------------------------------------------

describe("guides/amounts: the two helpers", () => {
  it("units to text, and text to units", () => {
    assert.strictEqual(show(1_500_000n, 6), "1.5");
    assert.strictEqual(parse("1.5", 6), 1_500_000n);
    assert.strictEqual(BigDecimal.format(BigDecimal.make(1_500_000n, 6)), "1.5");
    assert.strictEqual(BigDecimal.scale(BigDecimal.fromStringUnsafe("1.5"), 6).value, 1_500_000n);
    for (const [units, decimals, text] of [
      [0n, 6, "0"],
      [1_000_000n, 6, "1"],
      [1_234_567_891_000n, 6, "1234567.891"],
      [1_123_456n, 6, "1.1234"],
      [1_999_999n, 6, "1.9999"],
      [150n, 2, "1.5"],
      [7n, 0, "7"],
    ] as const) {
      assert.strictEqual(show(units, decimals), text);
    }
  });

  it("the first trap: sixteen digits after the point are written with an exponent", () => {
    const exact = (units: bigint, decimals: number) =>
      BigDecimal.format(BigDecimal.make(units, decimals));
    assert.strictEqual(exact(10n ** 18n + 1n, 18), "1.000000000000000001e+0");
    assert.strictEqual(exact(1n, 18), "1e-18");
    // fifteen digits are still written out
    assert.strictEqual(exact(10n ** 18n + 1000n, 18), "1.000000000000001");
    // rounded first, to the digits that are shown
    assert.strictEqual(show(10n ** 18n + 1n, 18), "1");
    assert.strictEqual(show(1n, 18), "0");
  });

  it("the second trap: decimals the token does not have are dropped, unless refused", () => {
    const unchecked = (text: string, decimals: number) =>
      BigDecimal.scale(BigDecimal.fromStringUnsafe(text), decimals).value;
    assert.strictEqual(unchecked("1.123456789", 6), 1_123_456n);
    assert.isUndefined(parse("1.123456789", 6));
    // zeros at the end are no decimals
    assert.strictEqual(parse("1.5000000", 6), 1_500_000n);
    assert.strictEqual(parse("1.123456", 6), 1_123_456n);
  });

  it("what a form sends that is no amount", () => {
    // `fromString` reads an empty string as zero, and a minus sign as a negative amount
    assert.isTrue(Option.isSome(BigDecimal.fromString("")));
    for (const text of ["", "  ", "abc", "1,5", "-1", "0x10"]) assert.isUndefined(parse(text, 6));
    assert.strictEqual(parse(" 1.5 ", 6), 1_500_000n);
    assert.strictEqual(parse(".5", 6), 500_000n);
    assert.strictEqual(parse("0", 6), 0n);
  });
});

anvil("guides/amounts", (it) => {
  it.effect('a balance shown as 1.5, and "1.5" typed by a user sent as units', () =>
    Effect.gen(function* () {
      yield* AnvilNode.placeMulticall3();
      const { alice, bob, token } = yield* setup;
      const address = token.name().to!;
      // the fixture has 18 decimals: one and a half token, less the thousand units of the setup
      yield* sendNow(alice, Token.at(address).mint(alice, 15n * 10n ** 17n - 1000n));
      const counting = Counting.make();
      const text = yield* pay(address, bob, "1.5").pipe(counting.provide);
      assert.match(text, /^Sent 1\.5 of 1\.5 in block \d+$/);
      assert.strictEqual(yield* token.balanceOf(bob), 15n * 10n ** 17n);
      // the two reads are one request
      assert.strictEqual(counting.count("eth_call"), 1);
      assert.strictEqual(yield* pay(address, bob, "1.5"), "You hold 0 only");
      assert.strictEqual(
        yield* pay(address, bob, "0.0000000000000000001"),
        '"0.0000000000000000001" is not an amount of this token',
      );
    }).pipe(Effect.provide(Alice), quickly),
  );
});
