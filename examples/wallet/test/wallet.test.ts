import { describe } from "vite-plus/test";
import { Address, Amount } from "@ethect/core";
import { base } from "@ethect/core/chains";
import { Anvil, Eth } from "@ethect/core/rpc";
import {
  connect,
  expect,
  fund,
  linkOf,
  PASSWORD,
  paste,
  question,
  say,
  test,
  unlock,
  type World,
} from "./support.ts";

const SOMEONE = Address.makeUnsafe("0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc");

const status = (page: World["wallet"]) => page.getByRole("status");
const title = (wallet: World["wallet"]) => question(wallet).getByRole("heading");
const activity = (wallet: World["wallet"]) =>
  wallet.getByRole("region", { name: "What you agreed to" }).getByRole("listitem");
const apps = (wallet: World["wallet"]) =>
  wallet.getByRole("region", { name: "Connected apps" }).getByRole("listitem");

/** A shop that is connected to a wallet with ten ether. */
const customer = async (world: World) => {
  const shop = await world.shop();
  await fund(world.wallet);
  await connect(world.wallet, await linkOf(shop));
  await expect(shop.locator("#account")).toHaveText(world.address);
  return shop;
};
const buy = (shop: World["wallet"]) => shop.getByRole("button", { name: /Buy a rose/ }).click();

describe.concurrent("the wallet and the shop", () => {
  test("connects from a link, and pays for a rose", async ({ world }) => {
    const { wallet } = world;
    const shop = await customer(world);
    await buy(shop);
    await expect(title(wallet)).toHaveText("Give 0.01 ETH");
    await expect(question(wallet)).toContainText("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
    await expect(question(wallet)).toContainText("Fee, at most");
    await say(wallet, "Send");
    await expect(status(shop)).toHaveText("Thank you! Your rose is on its way");
    await expect(activity(wallet)).toContainText("Done");
  });

  test("pays once when it is closed after the yes, and before the answer", async ({ world }) => {
    const shop = await customer(world);
    world.node("loses"); // the node has the transaction, and its answer is lost
    await buy(shop);
    await say(world.wallet, "Send");
    await expect(activity(world.wallet)).toContainText("0x");
    // the hash is written before the bytes leave: the node has to have them
    const sent = Eth.getTransactionCount(Address.makeUnsafe(world.address), "latest");
    await expect.poll(() => world.run(sent)).toBe(1);
    await world.wallet.close();

    world.node("up");
    const wallet = await world.tab();
    await unlock(wallet);
    await expect(status(shop)).toHaveText(/did not say whether it sent this/);
    await expect(question(wallet)).toHaveCount(0);
    await expect(activity(wallet)).toHaveCount(1);
    await expect(activity(wallet)).toContainText("Done");
    await expect(wallet.getByLabel("Account").locator("strong")).toHaveText(/^9\.98/);
  });
});

describe.runIf(process.env["NIGHT"]).concurrent("the wallet and the shop, at night", () => {
  test("tells the app when the person refuses to connect, then to pay", async ({ world }) => {
    const { wallet } = world;
    const shop = await world.shop();
    await paste(wallet, await linkOf(shop));
    await expect(title(wallet)).toHaveText("Connect an app to your wallet?");
    await expect(question(wallet)).toContainText("Nobody has checked who it is");
    await say(wallet, "Refuse");
    await expect(status(shop)).toHaveText(/refused/i);

    await shop.reload();
    await expect(shop.locator("#link")).toHaveText(/^wc:/);
    await fund(wallet);
    await connect(wallet, await linkOf(shop));
    await buy(shop);
    await say(wallet, "Refuse");
    await expect(status(shop)).toHaveText("You refused in your wallet. Nothing was paid");
    await expect(activity(wallet)).toHaveCount(0);
  });

  test("asks again after a restart in the middle of a request", async ({ world }) => {
    const shop = await customer(world);
    await buy(shop);
    await expect(title(world.wallet)).toHaveText("Give 0.01 ETH");
    await world.wallet.close();

    const wallet = await world.tab();
    await unlock(wallet);
    await expect(title(wallet)).toHaveText("Give 0.01 ETH");
    await say(wallet, "Send");
    await expect(status(shop)).toHaveText("Thank you! Your rose is on its way");
  });

  test("has two apps at once, one question after the other", async ({ world }) => {
    const { wallet } = world;
    const shop = await customer(world);
    const other = await world.app({ name: "Other app" });
    await connect(wallet, other.uri);
    await expect(apps(wallet)).toHaveCount(2);

    await buy(shop);
    await expect(title(wallet)).toHaveText("Give 0.01 ETH");
    const signed = other.ask("personal_sign", ["Good morning", world.address]);
    await say(wallet, "Send");
    await expect(title(wallet)).toHaveText("Sign a message");
    await expect(question(wallet)).toContainText("“Other app”");
    await say(wallet, "Sign");
    expect(await signed).toMatch(/^0x[0-9a-f]{130}$/);
    await expect(status(shop)).toHaveText("Thank you! Your rose is on its way");

    await apps(wallet)
      .filter({ hasText: "Flower shop" })
      .getByRole("button", { name: "Disconnect" })
      .click();
    await expect(shop.locator("#link")).toBeVisible();
    await expect(apps(wallet)).toHaveCount(1);
  });

  test("closes the question of an app that leaves", async ({ world }) => {
    const { wallet } = world;
    const shop = await customer(world);
    await buy(shop);
    await expect(title(wallet)).toHaveText("Give 0.01 ETH");
    await shop.getByRole("button", { name: "Disconnect" }).click();
    await expect(question(wallet)).toHaveCount(0);
    await expect(status(wallet)).toHaveText(/Nobody waits for that answer any more/);
    await expect(apps(wallet)).toHaveCount(0);
  });

  test("shows a question in two tabs, and pays once from each", async ({ world }) => {
    const shop = await customer(world);
    const [one, two] = [world.wallet, await world.tab()];
    await unlock(two);
    for (const [here, there] of [
      [one, two],
      [two, one],
      [one, two],
    ] as const) {
      await buy(shop);
      await expect(title(there)).toHaveText("Give 0.01 ETH");
      await say(here, "Send");
      await expect(question(there)).toHaveCount(0);
      await expect(status(shop)).toHaveText("Thank you! Your rose is on its way");
    }
    await expect(activity(two)).toHaveCount(3);
    await expect(two.getByLabel("Account").locator("strong")).toHaveText(/^9\.96/);
  });

  test("loses no payment when two tabs send before the next block", async ({ world }) => {
    const app = await world.app();
    await fund(world.wallet);
    await connect(world.wallet, app.uri);
    const other = await world.tab();
    await unlock(other);
    await world.run(Anvil.setAutomine(false));
    for (const tab of [world.wallet, other, world.wallet]) {
      const call = { from: world.address, to: SOMEONE, value: `0x${Amount.ether.toString(16)}` };
      const sent = app.ask("eth_sendTransaction", [call]);
      await say(tab, "Send");
      expect(await sent).toMatch(/^0x/);
    }
    const before = await world.run(Eth.getBalance(SOMEONE));
    await world.run(Anvil.mine());
    expect(await world.run(Eth.getBalance(SOMEONE))).toBe(before + 3n * Amount.ether);
  });

  test("keeps what it did when it cannot read it, and goes on beside it", async ({ world }) => {
    const { wallet } = world;
    const later = `{"version":9}`; // of a wallet that came after this one
    await wallet.evaluate((text) => localStorage.setItem("wallet.activity", text), later);
    await wallet.reload();
    await unlock(wallet);
    await expect(wallet.getByRole("alert")).toContainText("cannot read");
    await buy(await customer(world));
    await say(wallet, "Send");
    await expect(activity(wallet)).toContainText("Done");
    await expect(wallet.getByRole("alert")).toContainText("cannot read");
    const kept = () => wallet.evaluate(() => Object.values(localStorage));
    expect(await kept()).toContain(later);
    await wallet.getByRole("button", { name: "I looked. Forget it" }).click();
    await expect(wallet.getByRole("alert")).toHaveCount(0);
    expect(await kept()).not.toContain(later);
  });

  test("says that it cannot pay, and offers no yes", async ({ world }) => {
    const { wallet } = world;
    const shop = await world.shop();
    await connect(wallet, await linkOf(shop));
    await buy(shop);
    await expect(title(wallet)).toHaveText("You cannot pay this");
    await expect(question(wallet)).toContainText("It takes 0.01 ETH, and you hold 0");
    await expect(question(wallet).getByRole("button")).toHaveText(["Refuse"]);
  });

  test("says what is wrong with a link", async ({ world }) => {
    const { wallet } = world;
    await paste(wallet, "https://example.com");
    await expect(status(wallet)).not.toHaveText(/^$|Looking/);
    const shop = await world.shop();
    const link = await linkOf(shop);
    await paste(wallet, link.replace(/expiryTimestamp=\d+/, "expiryTimestamp=1700000000"));
    await expect(status(wallet)).toHaveText(/too old/);
    await connect(wallet, link);
    await world.faster(5); // it waits a while for the app to answer
    await paste(wallet, link);
    await expect(status(wallet)).toHaveText(/used already/);
    await expect(apps(wallet)).toHaveCount(1);
  });

  test("cannot connect an app of another chain", async ({ world }) => {
    const { wallet } = world;
    const app = await world.app({ chains: [base] });
    await paste(wallet, app.uri);
    await expect(title(wallet)).toHaveText("This app cannot use your wallet");
    await expect(question(wallet)).toContainText("8453");
    await expect(question(wallet).getByRole("button")).toHaveText(["Refuse"]);
    await say(wallet, "Refuse");
    await expect(app.session).rejects.toThrow();
  });

  test("says that the relay is away", async ({ world }) => {
    const { wallet } = world;
    const shop = await world.shop();
    const link = await linkOf(shop);
    await world.faster(5);
    world.relay("down");
    await paste(wallet, link);
    await expect(status(wallet)).toHaveText(/relay.* cannot be reached/);
    world.relay("up");
    await connect(wallet, link);
  });

  test("says that an answer waits while the relay is away, and it goes out later", async ({
    world,
  }) => {
    const { wallet } = world;
    const app = await world.app();
    await connect(wallet, app.uri);
    const signed = app.ask("personal_sign", ["Good morning", world.address]);
    await expect(title(wallet)).toHaveText("Sign a message");
    await expect(wallet.getByRole("alert")).toHaveCount(0);
    world.relay("down");
    await expect(wallet.getByRole("alert")).toHaveText(/goes out once it is back/);
    await say(wallet, "Sign");
    await expect(status(wallet)).toHaveText("Done");

    world.relay("up");
    expect(await signed).toMatch(/^0x[0-9a-f]{130}$/);
    await expect(wallet.getByRole("alert")).toHaveCount(0);
  });

  test("is made with a password, opens with it alone, and is not made twice", async ({ world }) => {
    const { wallet } = world;
    await wallet.evaluate(() => localStorage.clear());
    await wallet.reload();
    await wallet.getByLabel("Password").fill(PASSWORD);
    await wallet.getByLabel("The same again").fill(PASSWORD);
    await wallet.getByRole("button", { name: "Make it" }).click();
    const address = await wallet.getByLabel("Account").locator("code").innerText();
    expect(address).not.toBe(world.address);

    const later = await world.tab();
    await unlock(later, "not the password");
    await expect(status(later)).toHaveText("This is not the password");
    await unlock(later);
    await expect(later.getByLabel("Account").locator("code")).toHaveText(address);
  });
});
