import { fileURLToPath } from "node:url";
import { describe } from "vite-plus/test";
import { Connection } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { type App, appTest, expect } from "@ethect/examples-devnet/browser";

const test = appTest(fileURLToPath(new URL("..", import.meta.url)));
const VITALIK = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";

type Page = App["page"];
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const problem = ({ page }: App) => page.getByRole("alert");

/** Two prompts: this wallet has no ERC-7846. */
const signIn = async (app: App) => {
  await button(app.page, "Plain Wallet").click();
  await app.approve();
  await app.approve();
  await expect(button(app.page, "Sign out")).toBeVisible();
};
/** The user comes back to a tab. */
const visit = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

describe.concurrent("sign-in", () => {
  test("signs in, keeps a list over a reload, and signs out", async ({ app }) => {
    const { page } = app;
    await signIn(app);
    await page.getByLabel("Address").fill("0x12");
    await button(page, "Follow").click();
    await expect(problem(app)).toHaveText(/This is not an address/);
    await page.getByLabel("Address").fill(VITALIK);
    await button(page, "Follow").click();
    await expect(page.getByRole("listitem")).toHaveText(new RegExp(VITALIK));
    await expect(problem(app)).toBeHidden();

    await page.reload();
    await expect(page.getByRole("listitem")).toHaveText(new RegExp(VITALIK));
    expect(await page.evaluate(() => document.cookie)).not.toContain("session");

    await button(page, "Unfollow").click();
    await expect(page.getByRole("listitem")).toBeHidden();
    await button(page, "Sign out").click();
    await expect(button(page, "Plain Wallet")).toBeVisible();
    await page.reload();
    await expect(button(page, "Plain Wallet")).toBeVisible();
  });

  test("is not signed in by an answer that comes after Cancel", async ({ app }) => {
    const { page } = app;
    let answer = () => {};
    const waiting = new Promise<void>((resolve) => (answer = resolve));
    const asked = page.waitForRequest(
      (request) => request.postData()?.includes("signature") ?? false,
    );
    await page.route("**/api/session", async (route) => {
      if (route.request().method() === "POST") await waiting;
      await route.continue().catch(() => {}); // the page has given it up
    });
    await button(page, "Plain Wallet").click();
    await app.approve();
    await app.approve();
    await asked;
    const dropped = page.waitForEvent("requestfailed");
    await button(page, "Cancel").click();
    await dropped;
    answer();
    await expect(button(page, "Sign in as 0x7099…79C8")).toBeEnabled();
    await page.waitForTimeout(500);
    await page.reload();
    await expect(button(page, "Sign in as 0x7099…79C8")).toBeVisible();
  });
});

describe.runIf(process.env["NIGHT"]).concurrent("sign-in, at night", () => {
  test("asks once in a wallet that connects and signs in one prompt", async ({ app }) => {
    const { page, wallets } = app;
    await button(page, "Batching Wallet").click();
    await app.approve();
    await expect(button(page, "Sign out")).toBeVisible();
    const asked = (await app.run(wallets.batching.requests)).map(({ method }) => method);
    expect(asked).toContain("wallet_connect");
    expect(asked).not.toContain("personal_sign");
  });

  test("shows the message in the wallet: as text, and in hex when it is none", async ({ app }) => {
    const { page } = app;
    const message = page.locator("dialog[open] pre");
    await button(page, "Plain Wallet").click();
    await app.approve();
    await expect(message).toHaveText(/wants you to sign in with your Ethereum account:\n?0x7099/);
    await app.approve();
    await expect(button(page, "Sign out")).toBeVisible();

    for (const bytes of ["0xff00", "0x6100"]) {
      await page.evaluate((bytes) => {
        const sign = async (event: Event) => {
          const { info, provider } = (event as CustomEvent).detail;
          if (info.name !== "Plain Wallet") return;
          const [account] = await provider.request({ method: "eth_accounts" });
          provider.request({ method: "personal_sign", params: [bytes, account] }).catch(() => {});
        };
        window.addEventListener("eip6963:announceProvider", sign);
        window.dispatchEvent(new Event("eip6963:requestProvider"));
        window.removeEventListener("eip6963:announceProvider", sign);
      }, bytes);
      await expect(message).toHaveText(bytes);
      await app.reject();
    }
  });

  test("offers to sign again when the user refused, or gave up", async ({ app }) => {
    const { page } = app;
    await button(page, "Plain Wallet").click();
    await app.reject();
    await expect(problem(app)).toHaveText("You refused in your wallet");

    await button(page, "Plain Wallet").click();
    await app.approve(); // connects
    await app.reject(); // does not sign
    await expect(problem(app)).toHaveText("You refused in your wallet");
    await button(page, "Sign in as 0x7099…79C8").click();
    await app.approve();
    await expect(button(page, "Sign out")).toBeVisible();
  });

  test("keeps the session while the wallet is on another account", async ({ app }) => {
    const { page } = app;
    await signIn(app);
    const [, bob, carol] = await app.run(Eth.accounts());
    await app.run(app.wallets.plain.setAccounts([carol!]));
    await expect(button(page, "Sign in as 0x3C44…93BC")).toBeVisible();
    await expect(button(page, "Sign out")).toBeHidden();
    await app.run(app.wallets.plain.setAccounts([bob!]));
    await expect(button(page, "Sign out")).toBeVisible();

    // Signing in with the other account is what ends it.
    await app.run(app.wallets.plain.setAccounts([carol!]));
    await button(page, "Sign in as 0x3C44…93BC").click();
    await app.approve();
    await expect(button(page, "Sign out")).toBeVisible();
    await app.run(app.wallets.plain.setAccounts([bob!]));
    await expect(button(page, "Sign in as 0x7099…79C8")).toBeVisible();
  });

  test("shows the session while the wallet is only remembered", async ({ app }) => {
    const { page } = app;
    await signIn(app);
    // The next visit remembers another account, and its wallet is slow to say anything.
    const [, , carol] = await app.run(Eth.accounts());
    const remembered = Connection.toCookie({
      _tag: "Connected",
      wallet: "test.plain",
      accounts: [carol!],
      chainId: 31337,
    });
    await page.route(/\/plain$/, () => {});
    await page.evaluate((cookie) => (document.cookie = cookie), remembered);
    await page.reload();
    await expect(button(page, "Sign out").or(button(page, "Plain Wallet"))).toBeVisible();
    expect(await button(page, "Sign out").isVisible()).toBe(true);
  });

  test("changes no list but the one on screen", async ({ app }) => {
    const { page } = app;
    await signIn(app);
    const other = await page.context().newPage();
    await other.goto("/");
    await button(other, "Sign out").click();
    await button(other, "Batching Wallet").click();
    await other.locator("dialog").getByRole("button", { name: "Approve" }).click();
    await expect(other.locator("header")).toContainText("0xf39F…2266");

    // This window has not heard of it, and still shows the list of the other account.
    await page.getByLabel("Address").fill(VITALIK);
    await button(page, "Follow").click();
    await expect(problem(app)).toHaveText("You are signed in with another account now");
    await expect(button(page, "Sign in as 0x7099…79C8")).toBeVisible();
    await other.reload();
    await expect(button(other, "Sign out")).toBeVisible();
    await expect(other.getByRole("listitem")).toHaveCount(0);

    // Signed out there: this window hears of it when it asks.
    await button(page, "Sign in as 0x7099…79C8").click();
    await app.approve();
    await expect(button(page, "Sign out")).toBeVisible();
    await visit(other);
    await button(other, "Use another wallet").click();
    await button(other, "Sign out").click();
    await expect(button(other, "Plain Wallet")).toBeVisible();
    await page.getByLabel("Address").fill(VITALIK);
    await button(page, "Follow").click();
    await expect(problem(app)).toHaveText("You are signed out. Sign in again");
    await expect(button(page, "Sign out")).toBeHidden();
  });

  test("gives the page back when the server says nothing", async ({ app }) => {
    const { page } = app;
    await signIn(app);
    await page.clock.install();
    await page.route("**/api/**", () => {});
    await page.getByLabel("Address").fill(VITALIK);
    await button(page, "Follow").click();
    await expect(button(page, "Follow")).toBeDisabled();
    await page.clock.fastForward("00:11");
    await expect(problem(app)).toHaveText(/The server does not answer/);
    await expect(button(page, "Follow")).toBeEnabled();
    await expect(button(page, "Sign out")).toBeEnabled();
  });

  test("gives the page back when the wallet never answers", async ({ app }) => {
    const { page } = app;
    await page.route(/\/plain$/, () => {});
    await button(page, "Plain Wallet").click();
    await button(page, "Cancel").click();
    await button(page, "Batching Wallet").click();
    await app.approve();
    await expect(button(page, "Sign out")).toBeVisible();
  });

  test("can ask again when the server is away as the page opens", async ({ app }) => {
    const { page } = app;
    await signIn(app);
    await page.route("**/api/**", (route) => route.abort());
    await page.reload();
    await expect(problem(app)).toHaveText(/The server does not answer/);
    await page.unroute("**/api/**");
    await button(page, "Try again").click();
    await expect(button(page, "Sign out")).toBeVisible();
    await expect(page.getByText("You follow nobody yet")).toBeVisible();
  });

  test("says that the server is away", async ({ app }) => {
    const { page } = app;
    await signIn(app);
    await page.route("**/api/**", (route) => route.abort());
    await button(page, "Sign out").click();
    await expect(problem(app)).toHaveText(/The server does not answer/);
    await expect(button(page, "Sign out")).toBeEnabled();
  });
});
