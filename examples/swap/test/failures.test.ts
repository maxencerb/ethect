import { assert, layer } from "@effect/vitest";
import { Effect } from "effect";
import { Erc20, Signer, Tx } from "@ethect/core";
import { Anvil, Eth } from "@ethect/core/rpc";
import { TestSigner, TestWallet } from "@ethect/core/testing";
import { messageOf, type SwapFailure } from "../src/messages.ts";
import { bestQuote } from "../src/quote.ts";
import { swap } from "../src/swap.ts";
import { asked, Chain, Local, order, prompts, swapWith } from "./local.ts";

/** What the page says of a swap that fails. */
const said = <A, R>(swapping: Effect.Effect<A, SwapFailure, R>) =>
  swapping.pipe(Effect.flip, Effect.map(messageOf));

layer(Chain, { excludeTestServices: true, timeout: "60 seconds" })("a swap that fails", (it) => {
  it.effect("tells the user they declined, and sends nothing", () =>
    Effect.gen(function* () {
      const { account } = yield* Local;
      const wallet = yield* TestWallet.make({
        accounts: [yield* account],
        atomic: "none",
        approve: ({ method }) => method !== "eth_signTypedData_v4",
      });
      assert.strictEqual(
        yield* said(swapWith(wallet, yield* order("USDC", "WETH", "10"))),
        "You declined in your wallet. Nothing was sent.",
      );
    }),
  );

  it.effect("tells that the price moved", () =>
    Effect.gen(function* () {
      const { account } = yield* Local;
      const wallet = yield* TestWallet.make({ accounts: [yield* account], atomic: "none" });
      const wanted = yield* order("USDC", "WETH", "10");
      assert.strictEqual(
        yield* said(swapWith(wallet, { ...wanted, least: wanted.least * 2n })),
        "The price moved more than your slippage allows. Try again, or allow more.",
      );
      assert.deepStrictEqual(yield* prompts(wallet), []);
    }),
  );

  it.effect("tells that the deadline passed when the swap was mined too late", () =>
    Effect.gen(function* () {
      const { account, deployment } = yield* Local;
      const me = yield* account;
      const wallet = yield* TestWallet.make({ accounts: [me], atomic: "none" });
      const wanted = yield* order("ETH", "USDC", "1", { seconds: 60 });
      yield* Anvil.setAutomine(false);
      const failed = yield* swap(deployment, wanted, ({ pending }) =>
        pending
          ? Effect.orDie(
              Effect.gen(function* () {
                yield* Anvil.increaseTime(120n);
                yield* Anvil.mine(1);
              }),
            )
          : Effect.void,
      ).pipe(
        Effect.provide(Signer.wallet(wallet.provider)),
        Effect.ensuring(Effect.ignore(Anvil.setAutomine(true))),
        said,
      );
      assert.strictEqual(
        failed,
        "The swap was not mined in time, and nothing was swapped. Try again.",
      );
    }),
  );

  it.effect("sets the allowance of USDT to zero before it raises it", () =>
    Effect.gen(function* () {
      const { account, deployment } = yield* Local;
      const me = yield* account;
      const wanted = yield* order("USDT", "WETH", "100");
      yield* Erc20(wanted.from.address)
        .approve(deployment.permit2, 5n)

        .pipe(Tx.send, Tx.from(me), Effect.provide(TestSigner.layer({ unattended: true })));
      const wallet = yield* TestWallet.make({ accounts: [me], atomic: "none" });
      const { steps, received } = yield* swapWith(wallet, wanted);
      assert.deepStrictEqual(steps, ["reset", "approve", "sign", "swap"]);
      assert.strictEqual(received, wanted.quote.amountOut);
    }),
  );

  it.effect("tells that the balance is too low", () =>
    Effect.gen(function* () {
      const { account } = yield* Local;
      const wallet = yield* TestWallet.make({ accounts: [yield* account], atomic: "none" });
      assert.match(
        yield* said(swapWith(wallet, yield* order("USDC", "WETH", "10001"))),
        /TRANSFER_FROM_FAILED|balance/,
      );
    }),
  );

  it.effect("tells that the wallet stayed on another network", () =>
    Effect.gen(function* () {
      const { account } = yield* Local;
      const wallet = yield* TestWallet.make({
        accounts: [yield* account],
        atomic: "none",
        chains: [1],
      });
      assert.strictEqual(
        yield* said(swapWith(wallet, yield* order("ETH", "USDC", "1"))),
        "Your wallet is on another network, and did not switch.",
      );
    }),
  );

  it.effect("has no quote for a token without a pool", () =>
    Effect.gen(function* () {
      const { deployment } = yield* Local;
      const token = (symbol: string) => deployment.tokens.find((each) => each.symbol === symbol)!;
      const quote = yield* bestQuote(deployment, token("LONELY"), token("USDC"), 10n ** 18n);
      assert.isUndefined(quote);
    }),
  );

  it.effect("tells that the user cancelled it in their wallet", () =>
    Effect.gen(function* () {
      const { account, deployment } = yield* Local;
      const me = yield* account;
      const wallet = yield* TestWallet.make({ accounts: [me], atomic: "none" });
      const wanted = yield* order("ETH", "USDC", "1");
      yield* Anvil.setAutomine(false);
      const seen = asked.length;
      const cancel = Effect.gen(function* () {
        // Once the app has found the swap in the mempool, as it does at once.
        while (!asked.slice(seen).includes("eth_getTransactionByHash"))
          yield* Effect.sleep("5 millis");
        const nonce = yield* Eth.getTransactionCount(me, "latest");
        yield* Eth.sendTransaction({
          from: me,
          to: me,
          nonce,
          gas: 21_000n,
          maxFeePerGas: 10n ** 11n,
          maxPriorityFeePerGas: 10n ** 10n,
        });
        // The chain goes on: a block takes the cancellation, and others follow.
        yield* Effect.forever(Effect.andThen(Anvil.mine(1), Effect.sleep("50 millis")));
      });
      const text = yield* swap(deployment, wanted, ({ pending }) =>
        pending ? Effect.asVoid(Effect.forkScoped(cancel)) : Effect.void,
      ).pipe(
        Effect.provide(Signer.wallet(wallet.provider)),
        Effect.ensuring(Effect.ignore(Anvil.setAutomine(true))),
        said,
      );
      assert.strictEqual(
        text,
        "You replaced this transaction in your wallet. Nothing was swapped.",
      );
    }),
  );
});
