import { describe } from "vite-plus/test";
import { Address, Amount } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { AnvilNode, TestSigner } from "@ethect/core/testing";
import { type App, expect } from "@ethect/examples-devnet/browser";
import { test } from "./app.ts";

/** The page, or the frame it is in. */
type Shown = Pick<App["page"], "getByRole" | "getByText" | "getByLabel">;
const button = (page: Shown, name: string | RegExp) => page.getByRole("button", { name });
/** What the page says. The button says its own things. */
const status = (page: Shown) => page.getByRole("main").getByRole("status");
/** The list, and all that comes in its place: its name says what it is. */
const dialog = (page: Shown, name: string) => page.getByRole("dialog", { name });

/** An account, on the button. A wallet that has not confirmed it yet gives it another name. */
const account = (page: Shown, address: Address.Address) => {
  const text = Address.checksum(address);
  const name = `${text.slice(0, 6)}…${text.slice(-4)}`;
  return page.getByRole("button", { name, exact: true });
};
/** Each wallet has an account of its own. */
const [KEY, EXTENSION, , , PHONE, PASSKEY] = TestSigner.accounts;

const pick = async (page: Shown, wallet: string) => {
  await button(page, "Connect wallet").click();
  await button(dialog(page, "Connect wallet"), wallet).click();
};
/** The same from an account: its button opens it. */
const change = async (page: Shown, wallet: string) => {
  await button(page, /^0x/).click();
  await button(page, "Switch wallet").click();
  await button(dialog(page, "Connect wallet"), wallet).click();
};
const code = (page: Shown) => page.getByRole("img", { name: "Wallet connection QR code" });
/** The phone reads the code: see `scan.ts` of the stand-ins. */
const scan = (page: Shown) => button(page, "Copy link").click();

const pay = async (page: Shown) => {
  await page.getByLabel("Address").fill("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045");
  await page.getByLabel("Ether").fill("0.01");
  await button(page, "Pay").click();
};
/** One signature, and one payment. */
const use = async (page: Shown) => {
  await button(page, "Sign a message").click();
  await expect(status(page)).toHaveText(/^Signed: 0x[0-9a-f]{100}/);
  await pay(page);
  await expect(status(page)).toHaveText("Paid 0.01 ether");
};

describe.concurrent("every kind of wallet, in one list", () => {
  test("lists them all, and connects an extension", async ({ app }) => {
    const { page } = app;
    await button(page, "Connect wallet").click();
    const names = [
      "Batching Wallet Installed",
      "Plain Wallet Installed",
      "Coinbase Wallet Passkey",
      "Local key",
      "MetaMask QR code",
      "Rabby QR code",
      "All wallets",
      "WalletConnect",
      "I don’t have a wallet",
    ];
    const rows = page.getByRole("dialog").getByRole("button").filter({ hasText: /./ });
    await expect(rows).toHaveText(names, { useInnerText: true });
    await button(page, "Plain Wallet").click();
    await expect(dialog(page, "Confirm in Plain Wallet")).toBeVisible();
    await app.approve();
    await expect(account(page, EXTENSION)).toBeVisible();
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  test("asks for a wallet first, when a program needs one", async ({ app }) => {
    const { page } = app;
    await button(page, "Sign a message").click();
    await button(page, "Close").click();
    await expect(status(page)).toHaveText("You said no, and nothing was done");
    await button(page, "Sign a message").click();
    await button(page, "Plain Wallet").click();
    await app.approve();
    await expect(page.getByText("Review the message in Plain Wallet")).toBeVisible();
    await app.approve();
    await expect(status(page)).toHaveText(/^Signed: 0x[0-9a-f]{100}/);
  });

  test("connects a phone, and ends its session", async ({ app, standIns }) => {
    const { page } = app;
    await pick(page, "WalletConnect");
    await expect(code(page)).toBeVisible();
    await scan(page);
    await expect(account(page, PHONE)).toBeVisible();
    await use(page);
    await page.reload();
    await account(page, PHONE).click();
    await expect(dialog(page, "Account")).toContainText("Test phone");
    expect(await standIns.run(standIns.sessions)).toHaveLength(1);
    await button(page, "Disconnect").click();
    await expect(button(page, "Connect wallet")).toBeVisible();
    await expect.poll(() => standIns.run(standIns.sessions)).toHaveLength(0);
  });

  test("connects the Safe around the page, with no click", async ({ app, standIns }) => {
    await app.page.goto("/stand-ins/safe.html");
    const page = app.page.frameLocator("iframe");
    const { address } = standIns.safe;
    const safe = account(page, address);
    await expect(safe).toBeVisible();
    await use(page);
    expect(await app.run(Eth.getBalance(address, "latest"))).toBe((999n * Amount.ether) / 100n);
    // One that was left stays so. Nothing else can be picked there: a click asks it, with no list.
    await safe.click();
    await button(page, "Disconnect").click();
    await app.page.reload();
    await button(page, "Connect wallet").click();
    await safe.click();
    await expect(dialog(page, "Account")).toContainText("Safe");
    await expect(button(page, "Switch wallet")).toBeHidden();
  });
});

describe
  .runIf(process.env["NIGHT"])
  .concurrent("every kind of wallet, in one list, at night", () => {
    test("asks the phone from two tabs", async ({ app }) => {
      const { page } = app;
      await pick(page, "WalletConnect");
      await scan(page);
      await expect(account(page, PHONE)).toBeVisible();
      const tab = await page.context().newPage();
      await tab.goto("/");
      await expect(account(tab, PHONE)).toBeVisible();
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
      await pick(page, "Coinbase Wallet");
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
      await page.addInitScript((account) => {
        const event = "eip6963:announceProvider";
        window.addEventListener(event, (announced) => announced.stopImmediatePropagation(), true);
        let accounts: ReadonlyArray<string> = [];
        const answers = {
          eth_accounts: () => accounts,
          eth_requestAccounts: () => (accounts = [account]),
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
      }, PASSKEY);
      await page.reload();
      await account(page, PASSKEY).click();
      await expect(dialog(page, "Account")).toContainText("Coinbase Wallet");
      await expect(button(page, "Switch wallet")).toBeHidden();
      await button(page, "Disconnect").click();
      await button(page, "Connect wallet").click();
      await expect(account(page, PASSKEY)).toBeVisible();
      await expect(page.getByRole("dialog")).toBeHidden();
    });

    test("connects a key of the local node, with no prompt", async ({ app }) => {
      await pick(app.page, "Local key");
      await expect(account(app.page, KEY)).toBeVisible();
      await use(app.page);
    });
  });

describe.runIf(process.env["NIGHT"]).concurrent("what a user does in the middle", () => {
  test("goes back from each wallet, with nothing left behind", async ({ app, standIns }) => {
    const { page } = app;
    await pick(page, "WalletConnect");
    await expect(code(page)).toBeVisible();
    await button(page, "Back").click();
    await button(dialog(page, "Connect wallet"), "Plain Wallet").click();
    await app.reject();
    await expect(dialog(page, "Plain Wallet")).toContainText("Not approved in Plain Wallet.");
    await button(page, "Choose another wallet").click();
    await expect(dialog(page, "Connect wallet")).toBeVisible();
    expect(await standIns.run(standIns.sessions)).toHaveLength(0);
  });

  test("says no on the phone, and stays connected", async ({ app, standIns }) => {
    const { page } = app;
    await pick(page, "WalletConnect");
    await scan(page);
    await expect(account(page, PHONE)).toBeVisible();
    await standIns.run(standIns.refuse);
    await button(page, "Sign a message").click();
    await expect(status(page)).toHaveText("You said no, and nothing was done");
    await expect(account(page, PHONE)).toBeVisible();
  });

  test("approves on the phone once the page is closed", async ({ app, standIns }) => {
    const { page } = app;
    await pick(page, "WalletConnect");
    await page.route("**/scan", (route) => route.abort()); // the phone has the code, and waits
    const [read] = await Promise.all([page.waitForRequest("**/scan"), scan(page)]);
    await page.close();
    await standIns.run(standIns.scan(read.postData()!));
    const next = await page.context().newPage();
    await next.goto("/");
    await expect(account(next, PHONE)).toBeVisible();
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
    await pick(page, "Coinbase Wallet");
    await button(page, "Open Coinbase Wallet").click();
    await expect(account(page, PASSKEY)).toBeVisible();
  });

  test("sees the account while another wallet is asked, then the new one", async ({
    app,
    standIns,
  }) => {
    const { page } = app;
    await pick(page, "WalletConnect");
    await scan(page);
    await expect(account(page, PHONE)).toBeVisible();

    await change(page, "Plain Wallet");
    await expect(dialog(page, "Confirm in Plain Wallet")).toBeVisible();
    await expect(page.getByText("0x15d3…6A65")).toBeVisible();
    await app.reject();
    await expect(dialog(page, "Plain Wallet")).toContainText("Not approved in Plain Wallet.");
    await button(page, "Close").click();
    await button(page, "Sign a message").click();
    await expect(status(page)).toHaveText(/^Signed: 0x/);
    expect(await standIns.run(standIns.sessions)).toHaveLength(1);

    await change(page, "Plain Wallet");
    await app.approve();
    await expect(account(page, EXTENSION)).toBeVisible();
    await expect.poll(() => standIns.run(standIns.sessions)).toHaveLength(0);
  });
});

describe.runIf(process.env["NIGHT"]).concurrent("other browsers", () => {
  test("opens the app of a wallet on a phone, and shows no code", async ({ app }) => {
    const { page } = app;
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "userAgent", { value: "iPhone" }),
    );
    const APP = /^https:\/\/metamask\.app\.link\/wc\?uri=wc%3A/;
    await page.context().route(APP, (route) => route.fulfill({ body: "" }));
    await page.reload();
    const [opened] = await Promise.all([page.waitForEvent("popup"), pick(page, "MetaMask")]);
    await expect.poll(() => opened.url()).toMatch(APP);
    // The link is there for a browser that opened nothing.
    const link = page.getByRole("link", { name: "Open MetaMask" });
    await expect(link).toHaveAttribute("href", APP);
    await expect(code(page)).toBeHidden();
    await link.click();
    await expect(account(page, PHONE)).toBeVisible();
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
    await pick(page, "WalletConnect");
    await scan(page);
    await expect(account(page, PHONE)).toBeVisible();
  });
});

test("takes no account from a node that is away, and says so", async ({ app }) => {
  const { page } = app;
  await app.faster(5);
  app.node("down");
  await pick(page, "Local key");
  await expect(dialog(page, "Local key")).toContainText("Local key could not connect.");
  await page.getByText("What the wallet said").click();
  await expect(page.getByText(/ failed: /)).toBeVisible();
  app.node("up");
  await button(page, "Try again").click();
  await expect(account(page, KEY)).toBeVisible();
});

test("waits for a payment that was sent, however long the node is away", async ({ app }) => {
  const { page } = app;
  await app.faster(5);
  await pick(page, "Plain Wallet");
  await app.approve();
  await expect(account(page, EXTENSION)).toBeVisible();
  await pay(page);
  await page.locator("dialog[data-wallet]").waitFor();
  app.node("down");
  let refused = 0;
  page.on("requestfailed", () => refused++);
  await app.approve();
  // One wait gives up before: nothing asks them to pay again.
  await expect.poll(() => refused, { timeout: 12_000 }).toBeGreaterThan(10);
  await expect(status(page)).toHaveText("Sent…");
  app.node("up");
  await expect(status(page)).toHaveText("Paid 0.01 ether");
});
