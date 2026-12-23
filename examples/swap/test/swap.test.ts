import { assert, layer } from "@effect/vitest";
import { Effect } from "effect";
import { TestWallet } from "@ethect/core/testing";
import { messageOf } from "../src/messages.ts";
import { balance, Chain, Local, order, prompts, swapWith } from "./local.ts";

layer(Chain, { excludeTestServices: true, timeout: "60 seconds" })("a swap", (it) => {
  it.effect("asks for an approval, a signature and the swap, then for less the next time", () =>
    Effect.gen(function* () {
      const { account } = yield* Local;
      const me = yield* account;
      const wallet = yield* TestWallet.make({ accounts: [me], atomic: "none" });
      const wanted = yield* order("USDC", "WETH", "2000");

      const first = yield* swapWith(wallet, wanted);
      assert.deepStrictEqual(first.steps, ["approve", "sign", "swap"]);
      assert.strictEqual(first.received, wanted.quote.amountOut);
      assert.strictEqual(yield* balance(wanted.to.address, me), first.received);

      const second = yield* swapWith(wallet, yield* order("USDC", "WETH", "100"));
      assert.deepStrictEqual(second.steps, ["sign", "swap"]);
    }),
  );

  it.effect("is one prompt with a wallet that batches", () =>
    Effect.gen(function* () {
      const { account } = yield* Local;
      const me = yield* account;
      const wallet = yield* TestWallet.make({ accounts: [me], atomic: "supported" });
      const wanted = yield* order("USDC", "DAI", "500");
      const { received } = yield* swapWith(wallet, wanted);
      assert.deepStrictEqual(yield* prompts(wallet), ["wallet_sendCalls"]);
      assert.strictEqual(received, wanted.quote.amountOut);
    }),
  );

  it.effect("goes on one step at a time when the user declines to upgrade the account", () =>
    Effect.gen(function* () {
      const { account } = yield* Local;
      const me = yield* account;
      const wallet = yield* TestWallet.make({
        accounts: [me],
        atomic: "ready",
        approve: ({ method }) => method !== "upgrade",
      });
      const { steps } = yield* swapWith(wallet, yield* order("USDC", "WETH", "10"));
      assert.deepStrictEqual(steps, ["approve", "sign", "swap"]);
    }),
  );

  it.effect("starts from ether, and gives ether back", () =>
    Effect.gen(function* () {
      const { account } = yield* Local;
      const me = yield* account;
      const wallet = yield* TestWallet.make({ accounts: [me], atomic: "none" });
      const out = yield* order("ETH", "USDC", "1");
      const bought = yield* swapWith(wallet, out);
      assert.deepStrictEqual(bought.steps, ["swap"]);
      assert.strictEqual(bought.received, out.quote.amountOut);

      const back = yield* order("USDC", "ETH", "1000");
      const sold = yield* swapWith(wallet, back);
      assert.strictEqual(sold.received, back.quote.amountOut);

      const wrapped = yield* swapWith(wallet, yield* order("ETH", "WETH", "1"));
      const unwrapped = yield* swapWith(wallet, yield* order("WETH", "ETH", "1"));
      assert.strictEqual(wrapped.received, 10n ** 18n);
      assert.strictEqual(unwrapped.received, 10n ** 18n);
    }),
  );

  it.effect("says a token with a fee cannot be swapped, before any prompt", () =>
    Effect.gen(function* () {
      const { account } = yield* Local;
      const wallet = yield* TestWallet.make({ accounts: [yield* account], atomic: "none" });
      const said = yield* swapWith(wallet, yield* order("TAX", "USDC", "100")).pipe(
        Effect.flip,
        Effect.map(messageOf),
      );
      assert.strictEqual(
        said,
        "This token takes a fee on every transfer, and cannot be swapped here.",
      );
      assert.deepStrictEqual(yield* prompts(wallet), []);
    }),
  );
});
