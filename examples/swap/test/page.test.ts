import { fileURLToPath } from "node:url";
import { describe } from "vite-plus/test";
import { Amount } from "@ethect/core";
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

/** Presses the button of the page, then a wallet in its list. */
const choose = async (app: App, wallet: string) => {
  await button(app, "Connect wallet").click();
  await app.page.getByRole("dialog").getByRole("button", { name: wallet }).click();
  await app.approve();
  await expect(app.page.getByRole("dialog")).toBeHidden(); // nothing behind it can be typed in
};

const connect = async (app: App, wallet: string) => {
  await expect(button(app, "Connect a wallet")).toBeDisabled();
  await choose(app, wallet);
  await expect(button(app, "Enter an amount")).toBeVisible();
};

/** The wallet button says the account once somebody is connected. */
const disconnect = async (app: App) => {
  await button(app, /^0x/).click();
  await button(app, "Disconnect").click();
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
    await swap(app, "1000", "USDC", "ETH");
    for (const doing of ["Approving USDC", "Allowing the swap of USDC", "Swapping 1000 USDC"]) {
      await expect(status(app)).toContainText(doing);
      await app.approve();
    }
    await expect(status(app)).toHaveText(/^Swapped 1000 USDC for 0\.\d+ ETH$/);

    await disconnect(app);
    await connect(app, "Batching Wallet");
    await swap(app, "1000", "USDC", "ETH");
    await app.approve();
    await expect(status(app)).toHaveText(/^Swapped 1000 USDC for 0\.\d+ ETH$/);
  });

  test("says what went wrong, and takes the next try", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await swap(app, "1", "ETH", "USDC");
    await app.reject();
    await expect(status(app)).toHaveText("You refused in your wallet. Nothing was swapped");
    await button(app, "Swap").click();
    await app.approve();
    await expect(status(app)).toHaveText(/^Swapped 1 ETH for/);
    // The same swap is not one click away.
    await expect(button(app, "Enter an amount")).toBeDisabled();
  });
});

describe.runIf(process.env["NIGHT"]).concurrent("swap, at night", () => {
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

  test("swaps once when it is clicked twice", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await fill(app, "1", "ETH", "USDC");
    await button(app, "Swap").dblclick();
    await app.approve();
    await expect(status(app)).toHaveText(/^Swapped 1 ETH for/);
    await expect(app.page.locator("dialog[data-wallet]")).toHaveCount(0);
    const asked = await app.run(app.wallets.plain.requests);
    expect(asked.filter(({ method }) => method === "eth_sendTransaction").length).toBe(1);
  });

  test("says at once that it was clicked", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await fill(app, "1", "ETH", "USDC");
    await expect(button(app, "Swap")).toBeEnabled();
    app.node("silent");
    await button(app, "Swap").click();
    await expect(status(app)).toHaveText("Checking…");
    await expect(button(app, "Swapping…")).toBeDisabled();
  });

  test("asks about a prompt that was open when the page was left", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await swap(app, "1", "ETH", "USDC");
    await expect(app.page.locator("dialog[data-wallet]")).toBeVisible();
    await app.page.reload();
    await expect(status(app)).toContainText("Your wallet may have sent this");
    await app.reject(); // the window of the wallet is still there, and nobody hears its answer
    await fill(app, "1", "ETH", "USDC");
    await expect(button(app, "Look at your wallet first")).toBeDisabled();
    await button(app, "It is not: start again").click();
    await button(app, "Swap").click();
    await app.approve();
    await expect(status(app)).toHaveText(/^Swapped 1 ETH for/);
  });

  test("asks about a prompt that its wallet left without an answer", async ({ app }) => {
    await connect(app, "Plain Wallet");
    // The wallet is gone before its user answers, as an extension that is updated.
    await app.page.route(/\/plain$/, (route) =>
      route.request().postDataJSON().method === "eth_sendTransaction"
        ? route.abort()
        : route.fallback(),
    );
    await swap(app, "1", "ETH", "USDC");
    await expect(status(app)).toContainText("Your wallet may have sent this");
  });

  test("keeps what was filled in when a wallet connects", async ({ app }) => {
    await fill(app, "123", "USDT", "ETH");
    await app.page.getByLabel("Slippage").selectOption("0.1%");
    await choose(app, "Plain Wallet");
    await expect(button(app, "Swap")).toBeEnabled();
    await expect(app.page.getByLabel("You pay")).toHaveValue("123");
    await expect(app.page.getByLabel("Token to pay")).toHaveValue("USDT");
    await expect(app.page.getByLabel("Slippage")).toHaveValue("10");
  });

  test.skipIf(fork)("warns of a price that the swap itself moves", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await fill(app, "10", "ETH", "USDC");
    await expect(button(app, "Swap")).toBeEnabled();
    await expect(app.page.getByRole("alert")).toHaveCount(0);
    await fill(app, "1000", "ETH", "USDC");
    await expect(button(app, "Swap anyway")).toBeEnabled();
    await expect(app.page.getByRole("alert")).toHaveText(
      /^This swap moves the price: you get \d+% less/,
    );
  });

  test("shows no price while the node is silent about it", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await fill(app, "1", "ETH", "USDC");
    await expect(button(app, "Swap")).toBeEnabled();
    await app.faster(5);
    app.node("down");
    await expect(app.page.getByText("The network does not answer")).toBeVisible();
    await expect(button(app, "Looking for a price…")).toBeDisabled();
    await app.page.getByLabel("You pay").fill(""); // the balance is not read either
    await expect(button(app, "Enter an amount")).toBeDisabled();
    await expect(app.page.getByText("The network does not answer")).toBeVisible();
    await app.page.getByLabel("You pay").fill("1");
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
    await app.faster(5);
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
        maxFeePerGas: 100n * Amount.gwei,
        maxPriorityFeePerGas: 10n * Amount.gwei,
      }),
    );
    const cancelled = "You replaced the transaction in your wallet. Nothing was swapped";
    while ((await status(app).textContent()) !== cancelled) await app.mine();
  });
});
