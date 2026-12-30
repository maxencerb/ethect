import { assert, layer } from "@effect/vitest";
import { Context, Effect, Layer } from "effect";
import { type Address, Amount, Call, Erc20, Signer, Tx } from "@ethect/core";
import { Anvil, Eth } from "@ethect/core/rpc";
import { TestWallet } from "@ethect/core/testing";
import { Devnet } from "@ethect/examples-devnet";
import { deployTaxed, uniswap } from "../contracts/deploy.ts";
import { Permit2, PERMIT2, ROUTER, type Token, TOKENS } from "../src/contracts.ts";
import { inWords } from "../src/errors.ts";
import type { Tell } from "../src/pending.ts";
import { bestQuote } from "../src/quote.ts";
import { leastOf, type Order } from "../src/router.ts";
import { swap } from "../src/swap.ts";

const fork = process.env["MAINNET_RPC_URL"];

/** An account that no other test uses: they share a chain. */
class NextAccount extends Context.Service<NextAccount, Effect.Effect<Address.Address>>()(
  "test/NextAccount",
) {}
const Chain = Layer.effect(
  NextAccount,
  Effect.map(Eth.accounts(), (accounts) => {
    const left = [...accounts];
    return Effect.sync(() => left.shift()!);
  }),
).pipe(Layer.provideMerge(Devnet.layer({ contracts: uniswap, fork })));

const tokenOf = (symbol: string) => TOKENS.find((token) => token.symbol === symbol)!;

/** An order as the page makes it: what is typed, the best quote, half a percent of slippage. */
const orderOf = (from: Token, to: Token, typed: string) =>
  Effect.gen(function* () {
    const quote = yield* bestQuote(from, to, yield* Amount.parse(typed, from.decimals));
    assert.isDefined(quote, `a quote from ${from.symbol} to ${to.symbol}`);
    const order: Order = { from, to, quote, least: leastOf(quote.amountOut, 50) };
    return order;
  });
const order = (from: string, to: string, typed: string) =>
  orderOf(tokenOf(from), tokenOf(to), typed);

/** A wallet on an account of its own, that runs one call at a time unless the test says more. */
const newWallet = (options: Omit<TestWallet.Options, "accounts"> = {}) =>
  Effect.gen(function* () {
    const account = yield* yield* NextAccount;
    const wallet = yield* TestWallet.make({
      atomic: "none",
      ...options,
      accounts: [account],
      permitted: true, // the page is connected: it swaps
    });
    return {
      account,
      swap: (order: Order, tell: Tell = () => Effect.void) =>
        swap(order, account, tell).pipe(Effect.provide(Signer.wallet(wallet.provider))),
      /** What its user was asked, in order. */
      prompts: Effect.map(wallet.requests, (requests) =>
        requests.map(({ method }) => method).filter((method) => /send|sign/i.test(method)),
      ),
    };
  });

const SEND = "eth_sendTransaction";

layer(Chain, { excludeTestServices: true, timeout: "60 seconds" })("a swap", (it) => {
  it.effect("asks for an approval, a permission and the swap, then for less the next time", () =>
    Effect.gen(function* () {
      const wallet = yield* newWallet();
      const wanted = yield* order("USDC", "ETH", "2000");
      const { address } = wanted.from;
      assert.strictEqual(yield* wallet.swap(wanted), wanted.quote.amountOut);
      assert.deepStrictEqual(yield* wallet.prompts, [SEND, SEND, SEND]);

      yield* wallet.swap(yield* order("USDC", "ETH", "100"));
      assert.deepStrictEqual((yield* wallet.prompts).slice(3), [SEND, SEND]);

      // A permission that ends before the swap has to is no permission.
      const now = Number(yield* Call.timestamp);
      const permit = (expiration: number) =>
        Tx.send(Permit2(PERMIT2).approve(address, ROUTER, 10n ** 12n, expiration)).pipe(
          Tx.from(wallet.account),
        );
      yield* permit(now + 600);
      yield* wallet.swap(yield* order("USDC", "ETH", "100"));
      assert.deepStrictEqual((yield* wallet.prompts).slice(5), [SEND, SEND]);
      yield* permit(now + 6000);
      yield* wallet.swap(yield* order("USDC", "ETH", "100"));
      assert.deepStrictEqual((yield* wallet.prompts).slice(7), [SEND]);
    }),
  );

  it.effect("is one prompt with a wallet that batches", () =>
    Effect.gen(function* () {
      const wallet = yield* newWallet({ atomic: "supported" });
      // DAI is two pools away, or one. A fork fetches all of them from mainnet, slot by slot: minutes.
      const wanted = yield* order("USDC", fork ? "ETH" : "DAI", "500");
      assert.strictEqual(yield* wallet.swap(wanted), wanted.quote.amountOut);
      assert.deepStrictEqual(yield* wallet.prompts, ["wallet_sendCalls"]);
    }),
  );

  it.effect("goes on one step at a time when the user declines to upgrade the account", () =>
    Effect.gen(function* () {
      const wallet = yield* newWallet({
        atomic: "ready",
        approve: ({ method }) => Effect.succeed(method !== "upgrade"),
      });
      yield* wallet.swap(yield* order("USDC", "ETH", "10"));
      assert.deepStrictEqual((yield* wallet.prompts).slice(-3), [SEND, SEND, SEND]);
    }),
  );

  it.effect("starts from ether, and gives ether back", () =>
    Effect.gen(function* () {
      const wallet = yield* newWallet();
      const out = yield* order("ETH", "USDC", "1");
      assert.strictEqual(yield* wallet.swap(out), out.quote.amountOut);
      assert.deepStrictEqual(yield* wallet.prompts, [SEND]);
      const back = yield* order("USDC", "ETH", "1000");
      assert.strictEqual(yield* wallet.swap(back), back.quote.amountOut);
    }),
  );

  it.effect("sets the allowance of USDT to zero before it raises it", () =>
    Effect.gen(function* () {
      const wallet = yield* newWallet();
      const wanted = yield* order("USDT", "ETH", "100");
      yield* Tx.send(Erc20(wanted.from.address).approve(PERMIT2, 5n)).pipe(Tx.from(wallet.account));
      assert.strictEqual(yield* wallet.swap(wanted), wanted.quote.amountOut);
      assert.deepStrictEqual(yield* wallet.prompts, [SEND, SEND, SEND, SEND]);
    }),
  );

  it.effect("tells the user they refused, and sends nothing", () =>
    Effect.gen(function* () {
      const wallet = yield* newWallet({ approve: ({ method }) => Effect.succeed(method !== SEND) });
      const failure = yield* Effect.flip(wallet.swap(yield* order("USDC", "ETH", "10")));
      assert.strictEqual(inWords(failure), "You refused in your wallet. Nothing was swapped");
    }),
  );

  it.effect("tells that the price moved, before any prompt", () =>
    Effect.gen(function* () {
      const wallet = yield* newWallet();
      const wanted = yield* order("USDC", "ETH", "10");
      const failure = yield* Effect.flip(wallet.swap({ ...wanted, least: wanted.least * 2n }));
      assert.include(inWords(failure), "The price moved more than your slippage allows");
      assert.deepStrictEqual(yield* wallet.prompts, []);
    }),
  );

  it.effect("tells that the deadline passed when the swap was mined too late", () =>
    Effect.gen(function* () {
      const wallet = yield* newWallet();
      const wanted = yield* order("ETH", "USDC", "1");
      yield* Anvil.setAutomine(false);
      // The block that takes it comes more than twenty minutes after it was sent.
      const late = Effect.andThen(Anvil.increaseTime(1300), Anvil.mine());
      const services = yield* Effect.context<Effect.Services<typeof late>>();
      const failure = yield* wallet
        .swap(wanted, ({ status }) =>
          Effect.sync(() => {
            if (status === "pending") Effect.runForkWith(services)(late);
          }),
        )
        .pipe(Effect.flip, Effect.ensuring(Effect.ignore(Anvil.setAutomine(true))));
      assert.include(inWords(failure), "The swap was not mined in time");
    }),
  );

  it.effect("tells that the wallet stayed on another network", () =>
    Effect.gen(function* () {
      const wallet = yield* newWallet({ chains: [1] });
      const failure = yield* Effect.flip(wallet.swap(yield* order("ETH", "USDC", "1")));
      assert.include(inWords(failure), "Your wallet is on another network");
    }),
  );

  it.effect("says a token with a fee cannot be swapped, before any prompt", ({ skip }) =>
    Effect.gen(function* () {
      if (fork) return skip();
      const wallet = yield* newWallet();
      const taxed = yield* deployTaxed(wallet.account);
      const failure = yield* Effect.flip(
        wallet.swap(yield* orderOf(taxed, tokenOf("USDC"), "100")),
      );
      assert.include(inWords(failure), "This token takes a fee on every transfer");
      assert.deepStrictEqual(yield* wallet.prompts, []);
    }),
  );

  it.effect("has no quote for a token without a pool", () =>
    Effect.gen(function* () {
      const lonely = { symbol: "LONELY", decimals: 18, address: PERMIT2 };
      assert.isUndefined(yield* bestQuote(lonely, tokenOf("USDC"), Amount.ether));
    }),
  );
});
