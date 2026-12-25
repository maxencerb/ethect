import { fileURLToPath } from "node:url";
import { describe } from "vite-plus/test";
import { Address, Erc20 } from "@ethect/core";
import { Anvil } from "@ethect/core/rpc";
import { Addresses } from "@ethect/examples-devnet";
import { type App, appTest, expect } from "@ethect/examples-devnet/browser";

// The commands and the subscriptions, on a chain, with a wallet. `update.test.ts` has the rest.
const test = appTest(fileURLToPath(new URL("..", import.meta.url)));

const bob = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"); // of Plain Wallet
const carol = Address.makeUnsafe("0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC");

const connect = async ({ page, approve }: App) => {
  await page.getByRole("button", { name: "Plain Wallet" }).click();
  await approve();
  await expect(page.getByText("0x7099…79C8")).toBeVisible();
};

const pay = async ({ page }: App, amount: string) => {
  await page.getByLabel("To").fill(carol);
  await page.getByLabel("Amount").fill(amount);
  await page.getByLabel("Amount").press("Enter");
};

const status = ({ page }: App) => page.getByRole("status");

describe.concurrent("pay", () => {
  test("pays, and the balance follows the chain", async ({ app }) => {
    await connect(app);
    await expect(app.page.getByText("10,000 USDC")).toBeVisible();
    await pay(app, "12.50");
    await app.approve();
    await expect(status(app)).toHaveText("Paid 12.5 USDC to 0x3C44…93BC");
    await expect(app.page.getByText("9,987.5 USDC")).toBeVisible();
    const held = await app.run(Erc20(Addresses.USDC).balanceOf(carol));
    expect(held).toBe(10_012_500_000n);
  });

  test("says so when the person refuses to connect, then to pay", async ({ app }) => {
    await app.page.getByRole("button", { name: "Plain Wallet" }).click();
    await app.reject();
    await expect(app.page.getByRole("alert")).toHaveText(/^You refused in your wallet/);

    await connect(app);
    await pay(app, "1");
    await app.reject();
    await expect(status(app)).toHaveText("You refused in your wallet. Nothing was paid");
  });

  test("says so when the payment reverts in its block", async ({ app }) => {
    await connect(app);
    await app.run(Anvil.setAutomine(false));
    await pay(app, "1");
    await app.approve();
    await expect(status(app)).toHaveText("Sent. Waiting for its block…");
    // Between the check and the block, the money went elsewhere.
    await app.run(Anvil.dealERC20(bob, Addresses.USDC, 0n));
    await app.run(Anvil.mine());
    await expect(status(app)).toHaveText(/^USDC refused the payment/);
    await expect(app.page.getByText("0 USDC", { exact: true })).toBeVisible();
  });

  test("waits for the block while the node is away", async ({ app }) => {
    await connect(app);
    await app.run(Anvil.setAutomine(false));
    await pay(app, "1");
    await app.approve();
    await expect(status(app)).toHaveText("Sent. Waiting for its block…");
    app.node("down");
    await expect(app.page.getByRole("alert")).toHaveText(/^The network does not answer/);
    await app.run(Anvil.mine());
    app.node("up");
    await expect(status(app)).toHaveText("Paid 1 USDC to 0x3C44…93BC");
    await expect(app.page.getByText("9,999 USDC")).toBeVisible();
    await expect(app.page.getByRole("alert")).toBeEmpty();
  });

  test("keeps the wallet over a reload, and forgets it when asked", async ({ app }) => {
    const { page } = app;
    const title = page.getByRole("heading", { name: "Pay in USDC" });
    await connect(app);
    await expect(title).toBeFocused();
    await page.reload();
    await expect(page.getByText("10,000 USDC")).toBeVisible();
    await page.getByRole("button", { name: "Disconnect" }).click();
    await expect(page.getByRole("button", { name: "Plain Wallet" })).toBeVisible();
    await expect(title).toBeFocused();
    await page.reload();
    await expect(page.getByRole("button", { name: "Plain Wallet" })).toBeVisible();
    await expect(page.getByLabel("Amount")).toBeHidden();
  });
});
