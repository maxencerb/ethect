import { assert } from "@effect/vitest";
import { BigDecimal, Effect } from "effect";
import { encodeAbiParameters } from "viem";
import { Address, type Call, Hex, type Transport } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { programs } from "../harness/page.ts";
import { sendNow } from "../tx/kit.ts";

// The files of `guides/contracts`, taken from the page. What surrounds them is what the page finds
// on mainnet: Multicall3, two tokens, and the price of one ether, at the addresses it names.

interface Guide {
  readonly worth: (
    owner: Address.Address,
    stablecoins: ReadonlyArray<Address.Address>,
  ) => Effect.Effect<
    BigDecimal.BigDecimal,
    { readonly _tag: string; readonly message: string },
    Call.Reader | Transport.Transport
  >;
}

const FEED = Address.makeUnsafe("0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419");
const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const DAI = Address.makeUnsafe("0x6B175474E89094C44Da98b954EedeAC495271d0F");
const OWNER = Address.makeUnsafe("0x0000000000000000000000000000000000001000");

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

/** What the page reads: two dollars of ether at 4 000, and 1.5 of each token. */
const market = Effect.gen(function* () {
  yield* AnvilNode.placeMulticall3();
  const [alice] = yield* Eth.accounts();
  const code = yield* Eth.getCode(yield* deploy(TokenCode));
  for (const token of [USDC, DAI]) {
    yield* Anvil.setCode(token, code);
    yield* sendNow(alice!, Token(token).mint(OWNER, 15n * 10n ** 17n));
  }
  yield* Anvil.setBalance(OWNER, 5n * 10n ** 14n);
  const { timestamp } = (yield* Eth.getBlockByNumber("latest", false))!;
  return { now: timestamp };
});

const guide = programs<Guide>("guides/contracts", ["contracts.ts", "price.ts", "worth.ts"]);

anvil("guides/contracts", (it) => {
  it.effect("worth.ts: ether and tokens, in dollars, in one eth_call", () =>
    Effect.gen(function* () {
      const { worth } = yield* guide;
      const { now } = yield* market;
      yield* Anvil.setCode(FEED, feed(4000n * 10n ** 8n, now));
      const counting = Counting.make();
      const dollars = yield* worth(OWNER, [USDC, DAI]).pipe(counting.provide);
      assert.strictEqual(BigDecimal.format(dollars), "5");
      assert.strictEqual(counting.count("eth_call"), 1);
    }),
  );

  it.effect("price.ts: a price that is late is a failure, with how late", () =>
    Effect.gen(function* () {
      const { worth } = yield* guide;
      const { now } = yield* market;
      yield* Anvil.setCode(FEED, feed(4000n * 10n ** 8n, now - 5000n));
      const failure = yield* Effect.flip(worth(OWNER, [USDC, DAI]));
      assert.strictEqual(failure._tag, "OldPrice");
      assert.isAtLeast(Number((failure as unknown as { seconds: bigint }).seconds), 5000);
    }),
  );
});
