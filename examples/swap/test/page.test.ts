import { fileURLToPath } from "node:url";
import { describe } from "vite-plus/test";
import { Anvil, Eth } from "@ethect/core/rpc";
import { type App, appTest, expect } from "@ethect/examples-devnet/browser";
import { uniswap } from "../contracts/deploy.ts";
import { QUOTER } from "../src/contracts.ts";

const fork = process.env["MAINNET_RPC_URL"];
const test = appTest(fileURLToPath(new URL("..", import.meta.url)), { contracts: uniswap, fork });

/** What the page says of the swap. An `<output>`, as the quote is, has the same role. */
const status = ({ page }: App) => page.locator("p[role=status]");
const button = ({ page }: App, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true });

const connect = async (app: App, wallet: string) => {
  await expect(button(app, "Connect a wallet")).toBeDisabled();
  await button(app, wallet).click();
  await app.approve();
  await expect(button(app, "Disconnect")).toBeVisible();
};

const fill = async ({ page }: App, amount: string, from: string, to: string) => {
  await page.getByLabel("Token to pay").selectOption(from);
  await page.getByLabel("Token to receive").selectOption(to);
  await page.getByLabel("You pay").fill(amount);
};

const swap = async (app: App, amount: string, from: string, to: string) => {
  await fill(app, amount, from, to);
  await button(app, "Swap").click();
};

describe.concurrent("swap", () => {
  test("swaps a token in three prompts, or in one", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await swap(app, "1000", "USDC", "WETH");
    for (const asked of ["Send a transaction", "Sign typed data", "Send a transaction"]) {
      await expect(app.page.locator("dialog[data-wallet]")).toContainText(asked);
      await app.approve();
    }
    await expect(status(app)).toHaveText(/^Swapped 1,000 USDC for 0\.\d+ WETH$/);

    await button(app, "Disconnect").click();
    await connect(app, "Batching Wallet");
    await swap(app, "1000", "USDC", "WETH");
    await app.approve();
    await expect(status(app)).toHaveText(/^Swapped 1,000 USDC for 0\.\d+ WETH$/);
  });

  test("says what went wrong, and takes the next try", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await swap(app, "1", "ETH", "USDC");
    await app.reject();
    await expect(status(app)).toHaveText("You refused in your wallet. Nothing was sent");
    await button(app, "Swap").click();
    await app.approve();
    await expect(status(app)).toHaveText(/^Swapped 1 ETH for/);
  });

  test("says why it cannot swap an amount", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await expect(button(app, "Enter an amount")).toBeDisabled();
    for (const typed of ["abc", "0", "1,000", "1e3"]) {
      await fill(app, typed, "ETH", "USDC");
      await expect(button(app, "Not an amount of ETH")).toBeDisabled();
    }
    await fill(app, "99999999", "ETH", "USDC");
    await expect(button(app, "Not enough ETH")).toBeDisabled();
    // Every path reverts, as where no pool has the two tokens.
    await app.run(Anvil.setCode(QUOTER, "0x5f5ffd"));
    await fill(app, "1", "ETH", "USDC");
    await expect(button(app, "No pool for this swap")).toBeDisabled();
  });

  test("shows no price while the node is silent about it", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await fill(app, "1", "ETH", "USDC");
    await expect(button(app, "Swap")).toBeEnabled();
    app.node("down");
    await expect(app.page.getByText("The network does not answer")).toBeVisible();
    await expect(button(app, "Looking for a price…")).toBeDisabled();
    app.node("up");
    await expect(button(app, "Swap")).toBeEnabled();
  });

  test("finds its transaction again after a reload", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await app.run(Anvil.setAutomine(false));
    await swap(app, "2", "ETH", "USDC");
    await app.approve();
    await expect(status(app)).toHaveText("Swapping 2 ETH for USDC…");
    await app.page.reload();
    await expect(status(app)).toHaveText("Swapping 2 ETH for USDC…");
    await app.mine();
    await expect(status(app)).toHaveText("Swapped 2 ETH for USDC");
  });

  test("says that the user cancelled it in their wallet", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await app.run(Anvil.setAutomine(false));
    await swap(app, "1", "ETH", "USDC");
    // The page asks what it carries, to know it again under another hash.
    const looked = app.page.waitForResponse((response) =>
      Boolean(response.request().postData()?.includes("eth_getTransactionByHash")),
    );
    await app.approve();
    await looked;
    const [, bob] = await app.run(Eth.accounts());
    const nonce = await app.run(Eth.getTransactionCount(bob!, "latest"));
    await app.run(
      Eth.sendTransaction({
        from: bob!,
        to: bob!,
        nonce,
        gas: 21_000n,
        maxFeePerGas: 10n ** 11n,
        maxPriorityFeePerGas: 10n ** 10n,
      }),
    );
    const cancelled = "You replaced the transaction in your wallet. Nothing was swapped";
    while ((await status(app).textContent()) !== cancelled) await app.mine();
  });
});
