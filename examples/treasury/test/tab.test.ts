import { describe } from "vite-plus/test";
import { Anvil, Eth } from "@ethect/core/rpc";
import { TestSigner } from "@ethect/core/testing";
import { type App, expect } from "@ethect/examples-devnet/browser";
import { people } from "../contracts/deploy.ts";
import { test } from "./safe.ts";

const LIST = "ada.eth, 1250.50, Invoice 12\ngrace.eth, 0.2 ETH, Travel\nomar.eth, 7";

const status = ({ page }: App) => page.getByRole("status");
const prompt = ({ page }: App) => page.locator("dialog[data-wallet]");

const connect = async (app: App, wallet: string) => {
  await app.page.getByRole("button", { name: wallet }).click();
  await app.approve();
  await expect(app.page.getByLabel("Your account")).toContainText("10,000 USDC");
};
const pay = async (app: App, text = LIST) => {
  await app.page.getByLabel("Payments, one on each line").fill(text);
  await app.page.getByRole("button", { name: /^Pay \d/ }).click();
};
/** What a wallet was asked to send. */
const sent = async (app: App, wallet: "batching" | "plain") =>
  (await app.run(app.wallets[wallet].requests))
    .map(({ method }) => method)
    .filter((method) => /eth_send|wallet_send/.test(method));

describe.concurrent("in a tab", () => {
  test("says that it is in no Safe, and pays in one signature", async ({ app }) => {
    await expect(app.page.getByText("This page is not in a Safe")).toBeVisible();
    await connect(app, "Batching Wallet");
    await pay(app);
    await app.approve();
    await expect(status(app)).toContainText("Paid: 3 payments, 1,257.5 USDC and 0.2 ETH");
    expect(await sent(app, "batching")).toEqual(["wallet_sendCalls"]);
    await app.page.getByRole("button", { name: "Pay another list" }).click();
    await expect(app.page.getByLabel("Payments, one on each line")).toHaveValue("");
  });

  test("does not pay twice from two tabs", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await pay(app);
    await expect(prompt(app)).toBeVisible();
    const other = await app.page.context().newPage();
    await other.goto("/");
    await expect(other.getByRole("status")).toContainText("Another tab is paying this list");
    for (let left = 3; left > 0; left--) await app.approve();
    for (const page of [app.page, other]) {
      await expect(page.getByRole("status")).toContainText("Paid: 3 payments");
    }
  });
});

describe.runIf(process.env["NIGHT"]).concurrent("in a tab, at night", () => {
  test("pays one by one, and says how many are left when it stops", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await pay(app);
    await app.approve();
    await expect(status(app)).toContainText("1 of 3 payments made, 2 left");
    await app.reject();
    await expect(status(app).getByRole("alert")).toHaveText("You refused. Nothing was sent");
    await expect(status(app)).toContainText("1 of 3 payments made, 2 left");
    // It is there after a reload, and asks nothing by itself.
    await app.page.reload();
    await expect(status(app)).toContainText("1 of 3 payments made, 2 left");
    await app.page.getByRole("button", { name: "Pay the 2 left" }).click();
    await app.approve();
    await app.approve();
    await expect(status(app)).toContainText("Paid: 3 payments");
    // Three were paid, and the one its user refused was asked for once more.
    expect(await sent(app, "plain")).toEqual(Array(4).fill("eth_sendTransaction"));
  });

  test("gives back what is left as a list", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await pay(app);
    await app.approve();
    await expect(status(app)).toContainText("2 left");
    await app.reject();
    await app.page.getByRole("button", { name: "Change what is left" }).click();
    await expect(app.page.getByLabel("Payments, one on each line")).toHaveValue(
      [
        "0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f, 0.2 ETH, Travel",
        "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc, 7 USDC",
      ].join("\n"),
    );
  });

  test("asks about a window that was open when the page was left", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await pay(app);
    await expect(prompt(app)).toBeVisible();
    await app.page.reload();
    await expect(status(app)).toContainText("Your wallet was asked for 1 payment");
    await app.reject(); // the window of the wallet is still there, and the page hears no answer
    await app.page.getByRole("button", { name: "They are not" }).click();
    await expect(status(app)).toContainText("0 of 3 payments made, 3 left");
  });

  test("keeps a list that it cannot read, and pays no other until its user looked", async ({
    app,
  }) => {
    const { page } = app;
    await connect(app, "Plain Wallet");
    const kept = () =>
      page.evaluate(() =>
        Object.entries(localStorage).filter(([key]) => key.startsWith("sending:")),
      );
    await pay(app);
    await expect(prompt(app)).toBeVisible();
    const [[key]] = (await kept()) as [[string, string]];
    const later = `{"version":9,"to":"ada.eth"}`; // of a page that came after this one
    await page.evaluate(([key, text]) => localStorage.setItem(key!, text!), [key, later]);
    await page.reload();
    await expect(page.getByRole("alert")).toContainText("cannot read");
    await expect(page.getByRole("alert")).toContainText("ada.eth");
    await expect(page.getByLabel("Payments, one on each line")).toHaveCount(0);
    expect(await kept()).toEqual([[key, later]]);
    await app.reject(); // the window of the wallet is still there
    await page.getByRole("button", { name: "I looked. Start a new list" }).click();
    await expect(page.getByLabel("Payments, one on each line")).toBeVisible();
    expect(await kept()).toEqual([]);
  });

  test("waits again for what was sent before a reload", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await app.run(Anvil.setAutomine(false));
    await pay(app);
    await app.approve();
    await expect(status(app)).toContainText("Waiting for the network");
    await app.page.reload();
    await expect(status(app)).toContainText("Waiting for the network");
    await app.run(Anvil.setAutomine(true));
    await app.mine();
    await expect(status(app)).toContainText("Paid: 3 payments");
    expect(await sent(app, "batching")).toEqual(["wallet_sendCalls"]);
  });

  test("does not pay twice what was sped up while nobody looked", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await app.run(Anvil.setAutomine(false));
    await pay(app, "ada.eth, 1 ETH\nada.eth, 2 ETH");
    await app.approve();
    await expect(status(app)).toContainText("Waiting for the network");
    await app.page.goto("about:blank");
    // The user has the wallet send the same payment again, for a better fee.
    const [, bob] = TestSigner.accounts;
    await app.run(
      Eth.sendTransaction({
        from: bob,
        to: people.ada,
        value: 10n ** 18n,
        nonce: 0,
        maxFeePerGas: 10n ** 12n,
        maxPriorityFeePerGas: 10n ** 11n,
      }),
    );
    await app.run(Anvil.mine());
    // The page gives a payment that the node does not know two minutes. They go by at each look.
    await app.page.clock.install();
    await app.page.goto("/");
    await expect(async () => {
      await app.mine();
      await app.page.clock.fastForward("02:00");
      await expect(status(app)).not.toContainText("Waiting", { timeout: 1_000 });
    }).toPass({ timeout: 60_000 });
    await expect(status(app)).toContainText("this page does not know what it did");
    await app.page.getByRole("button", { name: "They are there" }).click();
    await expect(status(app)).toContainText("1 of 2 payments made, 1 left");
  });

  test.for(["down", "busy"] as const)(
    "sends nothing while the node is %s",
    async (state, { app }) => {
      await connect(app, "Batching Wallet");
      await app.page.getByLabel("Payments, one on each line").fill(LIST);
      await expect(app.page.getByRole("button", { name: /^Pay 3/ })).toBeEnabled();
      await app.faster(5);
      app.node(state);
      await app.page.getByRole("button", { name: /^Pay 3/ }).click();
      await expect(status(app).getByRole("alert")).toHaveText(
        "The network does not answer. Try again in a moment",
      );
      expect(await sent(app, "batching")).toEqual([]);
    },
  );

  test("offers no wallet in the frame of another site", async ({ app }) => {
    const { page } = app;
    const url = page.url();
    await page.context().grantPermissions(["local-network-access"]);
    await page
      .context()
      .route("https://other.example/", (route) =>
        route.fulfill({ contentType: "text/html", body: `<iframe src="${url}"></iframe>` }),
      );
    await page.goto("https://other.example/");
    const frame = page.frameLocator("iframe");
    await expect(frame.getByRole("alert")).toContainText("The site around this page is not Safe");
    await expect(frame.getByRole("button", { name: "Batching Wallet" })).toHaveCount(0);
  });
});
