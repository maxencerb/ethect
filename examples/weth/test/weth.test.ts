import { fileURLToPath } from "node:url";
import { describe } from "vite-plus/test";
import { Amount, Erc20 } from "@ethect/core";
import { Anvil, Eth } from "@ethect/core/rpc";
import { Addresses } from "@ethect/examples-devnet";
import { type App, appTest, expect } from "@ethect/examples-devnet/browser";

const fork = process.env["MAINNET_RPC_URL"];
const test = appTest(fileURLToPath(new URL("..", import.meta.url)), fork ? { fork } : {});

/** Presses the button of the page, then a wallet in its list. */
const choose = async ({ page }: App, wallet: string) => {
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("dialog").getByRole("button", { name: wallet }).click();
};

const connect = async (app: App, wallet = "Plain Wallet") => {
  await choose(app, wallet);
  await app.approve();
  await expect(app.page.getByLabel("Amount")).toBeVisible();
  await expect(app.page.getByRole("dialog")).toBeHidden();
};

/** The button, once somebody is connected: it says the account. */
const account = ({ page }: App, starts = "0x") =>
  page.getByRole("button", { name: new RegExp(`^${starts}`) });

const status = ({ page }: App) => page.getByRole("main").getByRole("status");

const submit = async ({ page }: App, amount: string, button: "Wrap" | "Unwrap") => {
  await page.getByLabel("Amount").fill(amount);
  await page.getByRole("button", { name: button, exact: true }).click();
};

describe.concurrent("weth", () => {
  test("wraps, unwraps, and shows both balances", async ({ app }) => {
    await connect(app);
    await expect(app.page.locator("#ether")).toHaveText("10,000");
    await expect(app.page.locator("#weth")).toHaveText("0");

    await submit(app, "1.5", "Wrap");
    await app.approve();
    await expect(status(app)).toHaveText("Wrapped 1.5 ether");
    await expect(app.page.locator("#weth")).toHaveText("1.5");

    await submit(app, "0.5", "Unwrap");
    await app.approve();
    await expect(status(app)).toHaveText("Unwrapped 0.5 ether");
    await expect(app.page.locator("#weth")).toHaveText("1");
  });

  test("says that it was sent, and waits for its block while the node is away", async ({ app }) => {
    await connect(app);
    await app.run(Anvil.setAutomine(false));
    await submit(app, "1", "Wrap");
    await expect(app.page.getByText("Review the payment in Plain Wallet")).toBeVisible();
    await app.approve();
    await expect(status(app)).toHaveText("Sent. Waiting for its block…");
    await app.faster(5);
    app.node("down");
    await expect(app.page.getByRole("alert")).toHaveText(/The network does not answer/);
    await app.run(Anvil.mine());
    app.node("up");
    await expect(status(app)).toHaveText("Wrapped 1 ether");
  });
});

describe.runIf(process.env["NIGHT"]).concurrent("weth, at night", () => {
  test("says so when the user refuses to connect, then to send", async ({ app }) => {
    await choose(app, "Plain Wallet");
    await app.reject();
    await expect(app.page.getByText("Not approved in Plain Wallet.")).toBeVisible();

    await app.page.getByRole("button", { name: "Try again" }).click();
    await app.approve();
    await submit(app, "1", "Wrap");
    await app.reject();
    await expect(status(app)).toHaveText("You refused in your wallet");
    await expect(app.page.getByRole("button", { name: "Wrap", exact: true })).toBeEnabled();
  });

  test("refuses what is no amount, and more than the account holds", async ({ app }) => {
    await connect(app);
    for (const typed of ["", "abc", "0", "-1", "1,5", "1e3", "0.0000000000000000001"]) {
      await submit(app, typed, "Wrap");
      await expect(status(app)).toHaveText(`"${typed}" is not an amount of ether`);
    }
    await submit(app, "10001", "Wrap");
    await expect(status(app)).toHaveText("You hold 10000 ether only");
    await submit(app, "1", "Unwrap");
    await expect(status(app)).toHaveText("You hold 0 wrapped ether only");
  });

  test("says so when nothing is left for the gas", async ({ app }) => {
    await connect(app);
    await submit(app, "10000", "Wrap");
    await app.approve();
    await expect(status(app)).toHaveText("Keep some ether to pay for the gas");
  });

  test("brings a wallet back from another chain", async ({ app }) => {
    await connect(app);
    await app.run(app.wallets.plain.setChain(1));
    await submit(app, "1", "Wrap");
    await app.approve(); // the switch
    await app.approve(); // the transaction
    await expect(status(app)).toHaveText("Wrapped 1 ether");
  });

  test("follows the account of the wallet, and what others send to it", async ({ app }) => {
    await connect(app);
    const [, , carol, dave] = await app.run(Eth.accounts());
    await app.run(app.wallets.plain.setAccounts([carol!]));
    await expect(account(app, "0x3C44")).toBeVisible();
    await app.run(Eth.sendTransaction({ from: dave!, to: carol!, value: Amount.ether }));
    await expect(app.page.locator("#ether")).toHaveText("10,001");
  });

  test("keeps the form while another wallet is asked", async ({ app }) => {
    const { page } = app;
    await connect(app);
    await expect(page.locator("#ether")).toHaveText("10,000");
    await account(app).click();
    await page.getByRole("button", { name: "Switch wallet" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Batching Wallet" }).click();
    await expect(page.locator("dialog[data-wallet]")).toBeVisible();
    await expect(page.locator("#ether")).toBeVisible({ timeout: 3000 });
    await expect(page.locator("#ether")).toHaveText("10,000");
    await app.reject();
    await page.getByRole("button", { name: "Close" }).click();
    await expect(account(app, "0x7099")).toBeVisible();
  });

  test("shows no balance of one account under the address of another", async ({ app }) => {
    await connect(app);
    await expect(app.page.locator("#ether")).toHaveText("10,000");
    const [, , carol] = await app.run(Eth.accounts());
    app.node("silent");
    await app.run(app.wallets.plain.setAccounts([carol!]));
    await expect(account(app, "0x3C44")).toBeVisible();
    // At once, not when the node is given up on.
    await expect(app.page.locator("#ether")).toHaveText("…", { timeout: 3000 });
    await expect(app.page.locator("#weth")).toHaveText("…");
  });

  test("says at once that it was clicked, and takes no second click", async ({ app }) => {
    await connect(app);
    app.node("silent");
    await submit(app, "1", "Wrap");
    await expect(status(app)).toHaveText("One moment…");
    await expect(app.page.getByRole("button", { name: "Wrap", exact: true })).toBeDisabled();
  });

  test("asks which of the two when the user presses Enter", async ({ app }) => {
    await connect(app);
    await app.page.getByLabel("Amount").fill("1");
    await app.page.getByLabel("Amount").press("Enter");
    await expect(status(app)).toHaveText("Press Wrap or Unwrap");
    await expect(app.page.locator("dialog[data-wallet]")).toHaveCount(0);
  });

  test("waits for a node that is down, and goes on when it is back", async ({ app }) => {
    await app.faster(5);
    app.node("down");
    await connect(app);
    await expect(app.page.getByRole("alert")).toHaveText(/The network does not answer/);
    app.node("up");
    await expect(app.page.locator("#ether")).toHaveText("10,000");
    await expect(app.page.getByRole("alert")).toBeHidden();
  });

  test("keeps the connection over a reload, and forgets it when asked", async ({ app }) => {
    const { page } = app;
    await connect(app);
    await page.reload();
    await expect(page.locator("#ether")).toHaveText("10,000");
    await submit(app, "1", "Wrap");
    await app.approve();
    await expect(status(app)).toHaveText("Wrapped 1 ether");
    await account(app).click();
    await page.getByRole("button", { name: "Disconnect" }).click();
    await expect(page.getByRole("button", { name: "Connect wallet" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Connect wallet" })).toBeVisible();
    await expect(page.getByLabel("Amount")).toBeHidden();
  });

  test("connects a wallet while the node keeps the page waiting", async ({ app }) => {
    await app.faster(5);
    app.node("silent");
    await app.page.reload();
    await connect(app);
    await expect(app.page.getByRole("alert")).toHaveText(/The network does not answer/);
    app.node("up");
    await expect(app.page.locator("#ether")).toHaveText("10,000");
  });

  test("says that a node asks for less, when it answers 429", async ({ app }) => {
    await connect(app);
    await expect(app.page.locator("#ether")).toHaveText("10,000");
    await app.faster(5);
    app.node("busy");
    await submit(app, "1", "Wrap");
    await expect(status(app)).toHaveText(/The network does not answer/);
  });

  test("keeps the wrapped ether of the account on chain", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await submit(app, "2", "Wrap");
    await app.approve();
    await expect(status(app)).toHaveText("Wrapped 2 ether");
    const [alice] = await app.run(Eth.accounts());
    const held = await app.run(Erc20(Addresses.WETH).balanceOf(alice!));
    expect(held).toBe(2n * Amount.ether);
  });
});
