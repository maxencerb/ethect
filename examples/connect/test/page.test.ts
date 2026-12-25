import { describe } from "vite-plus/test";
import { Address } from "@ethect/core";
import { AnvilNode } from "@ethect/core/testing";
import { type App, expect } from "@ethect/examples-devnet/browser";
import { test } from "./app.ts";

/** The page, or the frame it is in. */
type Shown = Pick<App["page"], "getByRole" | "getByText" | "getByLabel">;
const button = (page: Shown, name: string | RegExp) => page.getByRole("button", { name });
const status = (page: Shown) => page.getByRole("status");
const account = (page: Shown, wallet: string) =>
  page.getByText(new RegExp(`^0x.{4}….{4} in ${wallet.replace(/[()]/g, "\\$&")}$`));
const list = (page: Shown) => page.getByRole("dialog").getByRole("button");

const EXTENSION = "Plain Wallet";
const PASSKEY = "Coinbase Wallet (passkey)";
const PHONE = "WalletConnect";
const VITALIK = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";

const pick = async (page: Shown, name: string) => {
  await button(page, /^(Connect a|Change) wallet$/).click();
  await list(page).getByText(name, { exact: true }).click();
};
/** The phone reads the code: see `stand-ins/scan.ts`. */
const code = (page: Shown) => page.getByRole("link", { name: "Open a wallet of this device" });

/** One signature, and one payment. */
const use = async (page: Shown) => {
  await button(page, "Sign a message").click();
  await expect(status(page)).toHaveText(/^Signed: 0x[0-9a-f]{100}/);
  await page.getByLabel("Address").fill(VITALIK);
  await page.getByLabel("Ether").fill("0.01");
  await button(page, "Pay").click();
  await expect(status(page)).toHaveText("Paid 0.01 ether");
};

describe.concurrent("every kind of wallet, in one list", () => {
  test("lists them all, and connects an extension", async ({ app }) => {
    const { page } = app;
    await button(page, "Connect a wallet").click();
    const names = ["Close", "Batching Wallet", EXTENSION, PASSKEY, PHONE, "Local key"];
    await expect(list(page)).toHaveText(names);
    await button(page, EXTENSION).click();
    await expect(status(page)).toHaveText("Confirm in Plain Wallet");
    await app.approve();
    await expect(account(page, EXTENSION)).toBeVisible();
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  test("connects a phone, and ends its session", async ({ app, standIns }) => {
    const { page } = app;
    await pick(page, PHONE);
    await code(page).click();
    await expect(account(page, "Test phone")).toBeVisible();
    await use(page);
    await page.reload();
    await expect(account(page, "Test phone")).toBeVisible();
    expect(await standIns.run(standIns.sessions)).toHaveLength(1);
    await button(page, "Disconnect").click();
    await expect(button(page, "Connect a wallet")).toBeVisible();
    await expect.poll(() => standIns.run(standIns.sessions)).toHaveLength(0);
  });

  test("connects the Safe around the page, with no click", async ({ app, standIns }) => {
    await app.page.goto("/stand-ins/safe.html");
    const page = app.page.frameLocator("iframe");
    await expect(account(page, "Safe")).toHaveAttribute(
      "title",
      Address.checksum(standIns.safe.address),
    );
    await use(page);
    // Nothing else can be picked there, and one that was left stays so.
    await button(page, "Disconnect").click();
    await app.page.reload();
    await button(page, "Connect a wallet").click();
    await expect(list(page)).toHaveText(["Close", "Safe"]);
    await button(page, "Safe").click();
    await expect(account(page, "Safe")).toBeVisible();
  });
});

describe
  .runIf(process.env["NIGHT"])
  .concurrent("every kind of wallet, in one list, at night", () => {
    test("asks the phone from two tabs", async ({ app }) => {
      const { page } = app;
      await pick(page, PHONE);
      await code(page).click();
      await expect(account(page, "Test phone")).toBeVisible();
      const tab = await page.context().newPage();
      await tab.goto("/");
      await expect(account(tab, "Test phone")).toBeVisible();
      await use(tab);
      await page.bringToFront();
      await use(page);
      await tab.close();
      await button(page, "Sign a message").click();
      await expect(status(page)).toHaveText(/^Signed: 0x[0-9a-f]{100}/);
    });

    test("connects a passkey in a popup, and finds it after a reload", async ({
      app,
      standIns,
    }) => {
      const { page } = app;
      await pick(page, PASSKEY);
      await expect(account(page, PASSKEY)).toBeVisible();
      await use(page);
      const opened = await standIns.run(standIns.coinbase.opened);
      // the node it reads from is the one of the test, and no request leaves the machine
      const { httpUrl } = await app.run(AnvilNode.AnvilNode);
      const kept = await page.evaluate(() => JSON.stringify(Object.values(localStorage)));
      expect(kept).toContain(new URL(httpUrl).host);
      await page.reload();
      await expect(account(page, PASSKEY)).toBeVisible();
      expect(await standIns.run(standIns.coinbase.opened)).toBe(opened);
    });

    test("connects the app around the page, after its user agreed", async ({ app }) => {
      const { page } = app;
      // What the browser of Coinbase Wallet has: one provider, with this flag and no name, and no
      // extension that announces itself.
      await page.addInitScript(() => {
        const event = "eip6963:announceProvider";
        window.addEventListener(event, (announced) => announced.stopImmediatePropagation(), true);
        let accounts: ReadonlyArray<string> = [];
        const answers = {
          eth_accounts: () => accounts,
          eth_requestAccounts: () => (accounts = ["0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65"]),
          eth_chainId: () => "0x7a69",
        };
        Object.assign(window, {
          ethereum: {
            isCoinbaseBrowser: true,
            request: async ({ method }: { method: keyof typeof answers }) => answers[method](),
            on: () => {},
            removeListener: () => {},
          },
        });
      });
      await page.reload();
      await expect(account(page, "Coinbase Wallet")).toBeVisible();
      await expect(button(page, "Change wallet")).toBeHidden();
      await button(page, "Disconnect").click();
      await button(page, "Connect a wallet").click();
      await expect(list(page)).toHaveText(["Close", "Coinbase Wallet"]);
    });

    test("connects a key of the local node, with no prompt", async ({ app }) => {
      await pick(app.page, "Local key");
      await expect(account(app.page, "Local key")).toBeVisible();
      await use(app.page);
    });
  });

describe.runIf(process.env["NIGHT"]).concurrent("what a user does in the middle", () => {
  test("goes back from each wallet, with nothing left behind", async ({ app, standIns }) => {
    const { page } = app;
    await button(page, "Connect a wallet").click();
    for (const wallet of [PHONE, EXTENSION]) {
      await list(page).getByText(wallet, { exact: true }).click();
      if (wallet === PHONE) await expect(code(page)).toBeVisible();
      else await expect(status(page)).toHaveText(`Confirm in ${wallet}`);
      if (wallet === EXTENSION) await app.reject();
      else await button(page, "Back").click();
      await expect(list(page)).toHaveCount(6);
    }
    await expect(page.getByRole("alert")).toHaveText("You refused in your wallet");
    expect(await standIns.run(standIns.sessions)).toHaveLength(0);
  });

  test("says no on the phone, and stays connected", async ({ app, standIns }) => {
    const { page } = app;
    await pick(page, PHONE);
    await code(page).click();
    await expect(account(page, "Test phone")).toBeVisible();
    await standIns.run(standIns.refuse);
    await button(page, "Sign a message").click();
    await expect(status(page)).toHaveText("You refused in your wallet");
    await expect(account(page, "Test phone")).toBeVisible();
  });

  test("approves on the phone once the page is closed", async ({ app, standIns }) => {
    const { page } = app;
    await pick(page, PHONE);
    const uri = await code(page).getAttribute("href");
    await page.close();
    await standIns.run(standIns.scan(uri!));
    const next = await page.context().newPage();
    await next.goto("/");
    await expect(account(next, "Test phone")).toBeVisible();
  });

  test("opens the popup that the browser blocked, with one more click", async ({ app }) => {
    const { page } = app;
    await page.evaluate(() => {
      const open = window.open.bind(window);
      window.open = () => {
        window.open = open;
        return null;
      };
    });
    await pick(page, PASSKEY);
    await button(page, "Open Coinbase Wallet").click();
    await expect(account(page, PASSKEY)).toBeVisible();
  });

  test("sees the account while another wallet is asked, then the new one", async ({
    app,
    standIns,
  }) => {
    const { page } = app;
    await pick(page, PHONE);
    await code(page).click();
    await expect(account(page, "Test phone")).toBeVisible();

    await pick(page, EXTENSION);
    await expect(status(page)).toHaveText("Confirm in Plain Wallet");
    await expect(account(page, "Test phone")).toBeVisible();
    await app.reject();
    await expect(page.getByRole("alert")).toHaveText("You refused in your wallet");
    await button(page, "Close").click();
    await button(page, "Sign a message").click();
    await expect(status(page)).toHaveText(/^Signed: 0x/);
    expect(await standIns.run(standIns.sessions)).toHaveLength(1);

    await pick(page, EXTENSION);
    await app.approve();
    await expect(account(page, EXTENSION)).toBeVisible();
    await expect.poll(() => standIns.run(standIns.sessions)).toHaveLength(0);
  });
});

describe.runIf(process.env["NIGHT"]).concurrent("other browsers", () => {
  test("offers links to wallets on a phone, and no code", async ({ app }) => {
    const { page } = app;
    await page.addInitScript(() => {
      const matchMedia = window.matchMedia.bind(window);
      window.matchMedia = (query) => matchMedia(query === "(pointer: coarse)" ? "all" : query);
    });
    await page.reload();
    await pick(page, PHONE);
    const link = page.getByRole("link", { name: "Open MetaMask" });
    await expect(link).toHaveAttribute("href", /^https:\/\/metamask\.app\.link\/wc\?uri=wc%3A/);
    await expect(code(page)).toBeHidden();
    await link.click();
    await expect(account(page, "Test phone")).toBeVisible();
  });

  test("connects where the page may keep nothing", async ({ app }) => {
    const { page } = app;
    await page.addInitScript(() =>
      Object.defineProperty(window, "localStorage", {
        get: () => {
          throw new DOMException("Denied", "SecurityError");
        },
      }),
    );
    await page.reload();
    await pick(page, PHONE);
    await code(page).click();
    await expect(account(page, "Test phone")).toBeVisible();
  });
});

test("takes no account from a node that is away, and says so", async ({ app }) => {
  const { page } = app;
  await app.faster(10);
  app.node("down");
  await pick(page, "Local key");
  await expect(page.getByRole("alert")).toHaveText(/could not connect: .* failed: /);
  app.node("up");
  await list(page).getByText("Local key", { exact: true }).click();
  await expect(account(page, "Local key")).toBeVisible();
});
