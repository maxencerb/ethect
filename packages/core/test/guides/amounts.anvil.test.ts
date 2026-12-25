import { assert } from "@effect/vitest";
import { BigDecimal, Effect } from "effect";
import { encodeAbiParameters } from "viem";
import { Address, type Call, Hex, type Signer, type Transport } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { programs } from "../harness/page.ts";
import * as Refusing from "../harness/refusing.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly, sendNow } from "../tx/kit.ts";

// The files of `guides/amounts`, taken from the page. What surrounds them is what the page finds on
// mainnet: Multicall3, three tokens and their prices, at the addresses it names. The tokens are the
// fixture, each of 18 decimals.

type Failure = { readonly _tag: string; readonly message: string };

interface Guide {
  readonly pay: (
    to: Address.Address,
    typed: string,
  ) => Effect.Effect<
    string,
    Failure,
    Call.Reader | Transport.Transport | Signer.Signer | Signer.Sender
  >;
  readonly worth: (
    owner: Address.Address,
  ) => Effect.Effect<BigDecimal.BigDecimal, Failure, Call.Reader | Transport.Transport>;
  readonly rough: (
    owner: Address.Address,
  ) => Effect.Effect<
    { readonly dollars: BigDecimal.BigDecimal; readonly missing: number },
    Failure,
    Call.Reader | Transport.Transport
  >;
  readonly sendAll: (
    to: Address.Address,
  ) => Effect.Effect<
    string,
    Failure,
    Call.Reader | Transport.Transport | Signer.Signer | Signer.Sender
  >;
}

const guide = programs<Guide>("guides/amounts", [
  "tokens.ts",
  "pay.ts",
  "worth.ts",
  "rough.ts",
  "max.ts",
]);

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const WBTC = Address.makeUnsafe("0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599");
const WETH = Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");
const USDC_FEED = Address.makeUnsafe("0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6");
const BTC_FEED = Address.makeUnsafe("0xF4030086522a5bEEa4988F8cA5B36dbC97BeE88c");
const ETH_FEED = Address.makeUnsafe("0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419");
const BOB = Address.makeUnsafe("0x0000000000000000000000000000000000001000");

/**
 * Code that answers every call with the same words: 8, a price, and when it was given. The first is
 * `decimals()`, and all five are `latestRoundData()`.
 */
const feed = (price: bigint, updatedAt: bigint) => {
  const uint = { type: "uint256" } as const;
  const words = encodeAbiParameters(
    [uint, uint, uint, uint, uint],
    [8n, price, updatedAt, updatedAt, 8n],
  );
  // copies the 160 bytes that follow these ten, and returns them
  return Hex.concat(["0x60a0600a5f3960a05ff3", words]);
};

const market = Effect.gen(function* () {
  yield* AnvilNode.placeMulticall3();
  const [alice] = yield* Eth.accounts();
  const code = yield* Eth.getCode(yield* deploy(TokenCode));
  for (const token of [USDC, WBTC, WETH]) yield* Anvil.setCode(token, code);
  const { timestamp } = (yield* Eth.getBlockByNumber("latest", false))!;
  yield* Anvil.setCode(USDC_FEED, feed(10n ** 8n, timestamp));
  yield* Anvil.setCode(BTC_FEED, feed(50_000n * 10n ** 8n, timestamp));
  yield* Anvil.setCode(ETH_FEED, feed(4_000n * 10n ** 8n, timestamp));
  return { alice: alice!, now: timestamp };
});

anvil("guides/amounts", (it) => {
  it.effect("pay.ts: what was typed is sent as units, and never more than is held", () =>
    Effect.gen(function* () {
      const { pay } = yield* guide;
      const { alice } = yield* market;
      yield* sendNow(alice, Token(USDC).mint(alice, 2n * 10n ** 18n));
      assert.strictEqual(yield* pay(BOB, "1.5"), "Sent 1.5 USDC");
      assert.strictEqual(yield* Token(USDC).balanceOf(BOB), 15n * 10n ** 17n);
      assert.strictEqual(yield* pay(BOB, "1.5"), "You hold 0.5 USDC");
      const refused = yield* Effect.flip(pay(BOB, "0.0000000000000000001"));
      assert.strictEqual(refused._tag, "AmountError");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("worth.ts: three tokens at their prices, in one eth_call, and no late price", () =>
    Effect.gen(function* () {
      const { worth } = yield* guide;
      const { alice, now } = yield* market;
      yield* sendNow(alice, Token(USDC).mint(BOB, 15n * 10n ** 17n));
      yield* sendNow(alice, Token(WBTC).mint(BOB, 10n ** 16n));
      yield* sendNow(alice, Token(WETH).mint(BOB, 5n * 10n ** 17n));
      const counting = Counting.make();
      const dollars = yield* worth(BOB).pipe(counting.provide);
      assert.strictEqual(BigDecimal.format(dollars), "2501.5");
      assert.strictEqual(counting.count("eth_call"), 1);

      yield* Anvil.setCode(ETH_FEED, feed(4_000n * 10n ** 8n, now - 5_000n));
      assert.strictEqual((yield* Effect.flip(worth(BOB)))._tag, "OldPrice");
    }),
  );

  it.effect("rough.ts: the tokens that have a price, and how many have none", () =>
    Effect.gen(function* () {
      const { rough } = yield* guide;
      const { alice, now } = yield* market;
      yield* sendNow(alice, Token(USDC).mint(BOB, 15n * 10n ** 17n));
      yield* sendNow(alice, Token(WBTC).mint(BOB, 10n ** 16n));
      yield* sendNow(alice, Token(WETH).mint(BOB, 5n * 10n ** 17n));
      const total = Effect.map(rough(BOB), ({ dollars, missing }) => [
        BigDecimal.format(dollars),
        missing,
      ]);
      assert.deepStrictEqual(yield* total, ["2501.5", 0]);
      // one price is late, and the contract of another is not there any more
      yield* Anvil.setCode(ETH_FEED, feed(4_000n * 10n ** 8n, now - 5_000n));
      yield* Anvil.setCode(BTC_FEED, "0x");
      assert.deepStrictEqual(yield* total, ["1.5", 2]);
      // a node that does not serve the read is a failure, and no total of zero
      const refused = rough(BOB).pipe(Refusing.over({ methods: ["eth_call"] }));
      assert.strictEqual((yield* Effect.flip(refused))._tag, "RpcError");
    }),
  );

  it.effect("max.ts: all the ether but the fee, and nothing when the fee is more", () =>
    Effect.gen(function* () {
      const { sendAll } = yield* guide;
      const { alice } = yield* market;
      const held = yield* Eth.getBalance(alice);
      assert.match(yield* sendAll(BOB), /^Sent [\d.]+ ETH$/);
      const left = yield* Eth.getBalance(alice);
      assert.isTrue(left < held / 1_000n);
      yield* Anvil.setBalance(alice, 1_000n);
      assert.strictEqual(yield* sendAll(BOB), "There is not enough for the network fee");
      assert.strictEqual(yield* Eth.getBalance(alice), 1_000n);
    }).pipe(Effect.provide(Alice), quickly),
  );
});
