import type { Route } from "playwright";
import { describe } from "vite-plus/test";
import { Anvil, Eth } from "@ethect/core/rpc";
import { Address } from "@ethect/core";
import { Addresses, Devnet } from "@ethect/examples-devnet";
import {
  addressOf,
  agree,
  agreement,
  button,
  expect,
  held,
  review,
  signUp,
  status,
  test,
} from "./app.ts";

const deposited = /^(40|39\.99\d*) USDC$/;

describe.concurrent("gasless", () => {
  test("makes an account with a passkey, deposits with no ether, and withdraws", async ({
    person,
  }) => {
    const { app, laptop, fund } = person;
    const { page } = laptop;
    await expect(page.getByText("only key to your account")).toBeVisible();
    await signUp(laptop, "Ada's laptop");
    await fund(laptop, 100n);
    await review(page, "Deposit", "40");
    await expect(agreement(page)).toContainText("Paid by the app");
    await expect(agreement(page)).toContainText("Ada's laptop, this device");
    await agree(page);
    await expect(status(laptop)).toHaveText("Deposited 40 USDC");
    await expect(held(page, "Ready to deposit")).toHaveText("60 USDC");
    await expect(held(page, "In the vault")).toHaveText(deposited);

    await review(page, "Withdraw", "Max");
    await agree(page);
    await expect(status(laptop)).toHaveText("Withdrew everything");
    await expect(held(page, "In the vault")).toHaveText("0 USDC");
    const account = Address.makeUnsafe(await addressOf(page));
    expect(await app.run(Eth.getBalance(account))).toBe(0n);
  });

  test("takes the gas in USDC, and never more than it said", async ({ person }) => {
    const { laptop, fund } = person;
    const { page } = laptop;
    await signUp(laptop, "Ada's laptop");
    await fund(laptop, 100n);
    await page.getByLabel("Me, in USDC").check();

    // All of it leaves nothing for the gas.
    await review(page, "Deposit", "Max");
    await expect(status(laptop)).toContainText(
      /You have 100 USDC, and the gas can take .* or less/,
    );

    await review(page, "Deposit", "40");
    const gas = agreement(page).locator("dl div", { hasText: "Gas" }).locator("dd");
    await expect(gas).toHaveText(/^Up to [\d.]+ USDC$/);
    const most = Number(/[\d.]+/.exec(await gas.innerText())![0]);
    await agree(page);
    await expect(status(laptop)).toHaveText("Deposited 40 USDC");
    await expect(held(page, "Ready to deposit")).not.toHaveText("100 USDC");
    const left = Number.parseFloat(await held(page, "Ready to deposit").innerText());
    expect(left).toBeLessThan(60);
    expect(left).toBeGreaterThanOrEqual(60 - most);
  });
});

describe.runIf(process.env["NIGHT"]).concurrent("gasless, at night", () => {
  test("says that it was the gas, when the USDC for it left meanwhile", async ({ person }) => {
    const { app, laptop, fund } = person;
    const { page } = laptop;
    await signUp(laptop, "Ada's laptop");
    await fund(laptop, 100n);
    await page.getByLabel("Me, in USDC").check();
    await review(page, "Deposit", "40");
    await expect(agreement(page)).toBeVisible();
    // Another device of theirs spends all but what is deposited here.
    const account = Address.makeUnsafe(await addressOf(page));
    await app.run(Anvil.dealERC20(account, Addresses.USDC, 40n * Devnet.DOLLAR));
    await agree(page);
    await expect(status(laptop)).toContainText("There may not be enough USDC left for the gas");
    await expect(held(page, "Ready to deposit")).toHaveText("40 USDC");
    await expect(held(page, "In the vault")).toHaveText("0 USDC");
  });

  test("says so when the prompt is closed, and signs the same at the second click", async ({
    person,
  }) => {
    const { laptop, fund } = person;
    const { page } = laptop;
    await signUp(laptop, "Ada's laptop");
    await fund(laptop, 100n);
    await review(page, "Deposit", "40");
    await laptop.agrees(false);
    await agree(page);
    await expect(agreement(page).getByRole("alert")).toHaveText(
      "You closed the passkey prompt. Nothing was done",
    );
    await laptop.agrees(true);
    await agree(page);
    await expect(status(laptop)).toHaveText("Deposited 40 USDC");
  });

  test("offers to pay in USDC once the app has paid enough", async ({ person }) => {
    const { laptop, fund } = person;
    const { page } = laptop;
    await signUp(laptop, "Ada's laptop");
    await fund(laptop, 100n);
    for (const amount of ["1", "2", "3"]) {
      await review(page, "Deposit", amount);
      await agree(page);
      await expect(status(laptop)).toHaveText(`Deposited ${amount} USDC`);
    }
    await review(page, "Deposit", "4");
    await expect(status(laptop)).toContainText("The app pays for 3 operations a day");
    await button(page, "Pay the gas with my USDC").click();
    await agree(page);
    await expect(status(laptop)).toHaveText("Deposited 4 USDC");
  });

  for (const arrives of [true, false]) {
    test(`goes on after a reload, when what was signed ${arrives ? "has left" : "has not left"}`, async ({
      person,
    }) => {
      const { api, laptop, fund } = person;
      const { page, context } = laptop;
      await signUp(laptop, "Ada's laptop");
      await fund(laptop, 100n);
      await review(page, "Deposit", "40");
      // No answer comes, whether the service has the operation or not.
      let isCut = false;
      const silent = async (route: Route) => {
        if (!route.request().postData()!.includes("eth_sendUserOperation")) return route.fallback();
        if (arrives) await route.fetch({ url: `${api}/api/gas` });
        isCut = true;
      };
      await context.route("**/api/gas", silent);
      await agree(page);
      await expect.poll(() => isCut).toBe(true);
      await expect(status(laptop)).toHaveText("Depositing 40 USDC…");
      await expect(button(page, "Review")).toBeDisabled();
      await context.unroute("**/api/gas", silent);
      await page.reload();
      await expect(status(laptop)).toHaveText("Deposited 40 USDC");
      await expect(held(page, "Ready to deposit")).toHaveText("60 USDC");
      await expect(held(page, "In the vault")).toHaveText(deposited);
    });
  }

  test("keeps what was signed when it cannot read it, and signs nothing more until its person looked", async ({
    person,
  }) => {
    const { laptop, fund } = person;
    const { page } = laptop;
    await signUp(laptop, "Ada's laptop");
    await fund(laptop, 100n);
    const account = Address.makeUnsafe(await addressOf(page));
    const later = JSON.stringify({ version: 9 }); // of a page that came after this one
    const kept = () => page.evaluate((key) => localStorage.getItem(key), `signed:${account}`);
    await page.evaluate(
      ([key, text]) => localStorage.setItem(key!, text!),
      [`signed:${account}`, later],
    );
    await page.reload();
    await expect(page.getByRole("alert")).toContainText("cannot read");
    await page.getByLabel("Amount").fill("40");
    await expect(button(page, "Review")).toBeDisabled();
    expect(await kept()).toBe(later);
    await button(page, "I looked. Go on").click();
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(await kept()).toBeNull();
    await button(page, "Review").click();
    await agree(page);
    await expect(status(laptop)).toHaveText("Deposited 40 USDC");
  });

  test("keeps an account that it cannot read, and opens it with its passkey", async ({
    person,
  }) => {
    const { laptop } = person;
    const { page } = laptop;
    await signUp(laptop, "Ada's laptop");
    const account = await addressOf(page);
    await page.evaluate(() => localStorage.setItem("device", `{"version":9}`));
    await page.reload();
    await expect(page.getByRole("alert")).toContainText("cannot read");
    await expect(button(page, "Create an account")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("device"))).toBe(`{"version":9}`);
    await button(page, "Open my account").click();
    await expect(page.getByRole("region", { name: "Account" })).toContainText(account);
  });

  test("says that it takes long, and ends once the service is back, in two tabs", async ({
    person,
  }) => {
    const { laptop, fund } = person;
    const { page, context } = laptop;
    await signUp(laptop, "Ada's laptop");
    await fund(laptop, 100n);
    await review(page, "Deposit", "40");
    await expect(agreement(page)).toBeVisible();
    const down = (route: Route) => route.abort("connectionrefused");
    await context.route("**/api/gas", down);
    await laptop.faster(5);
    const tab = await context.newPage(); // it shows what the first one does
    await tab.goto(page.url());
    await agree(page);
    await expect(status(laptop)).toContainText("What you signed is kept");
    await expect(tab.getByRole("status")).toContainText("Depositing 40 USDC");
    await context.unroute("**/api/gas", down);
    await expect(status(laptop)).toHaveText("Deposited 40 USDC");
    await expect(tab.getByRole("status")).toHaveText("Deposited 40 USDC");
    await expect(held(tab, "Ready to deposit")).toHaveText("60 USDC");
  });
});
