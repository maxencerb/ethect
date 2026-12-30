import { describe } from "vite-plus/test";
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

describe.runIf(process.env["NIGHT"]).concurrent("devices", () => {
  test("finds the account another day, and with the passkey alone", async ({ person }) => {
    const { laptop } = person;
    const { page } = laptop;
    await signUp(laptop, "Ada's laptop");
    const address = await addressOf(page);
    await page.reload();
    await expect(page.locator("code")).toHaveText(address);

    await button(page, "Leave").click();
    await laptop.agrees(false);
    await button(page, "Open my account").click();
    await expect(page.getByRole("alert")).toContainText("You closed the passkey prompt");
    await laptop.agrees(true);
    await button(page, "Open my account").click();
    await expect(page.locator("code")).toHaveText(address);
  });

  test("lets a second device in, and only from the first", async ({ person }) => {
    const { laptop, another, fund } = person;
    await signUp(laptop, "Ada's laptop");
    await fund(laptop, 100n);
    const address = await addressOf(laptop.page);

    const phone = await another();
    await phone.page.getByLabel("Name this device").fill("Ada's phone");
    await button(phone.page, "Join the account of another device").click();
    const code = await phone.page.getByLabel("Code", { exact: true }).innerText();
    await expect(status(phone)).toHaveText("Waiting for the other device…");

    const typed = laptop.page.getByPlaceholder("ABCDE-FGHJK-MNPQR");
    await typed.fill("ABCDE-FGHJK-MNPQR");
    await button(laptop.page, "Add a device").click();
    await expect(laptop.page.getByRole("alert")).toContainText("No device shows this code");
    await typed.fill(code.toLowerCase());
    await button(laptop.page, "Add a device").click();
    await expect(agreement(laptop.page)).toContainText("Let Ada's phone in");
    await phone.page.reload(); // it still waits, with the same code
    await expect(phone.page.getByLabel("Code", { exact: true })).toHaveText(code);
    await agree(laptop.page);
    await expect(status(laptop)).toContainText("Ada's phone can use this account now");

    await expect(phone.page.locator("code")).toHaveText(address);
    await expect(phone.page.getByText("It has 100 USDC.")).toBeVisible();
    await button(phone.page, "Yes, open it").click();
    await expect(phone.page.locator("li")).toHaveText(["Ada's laptop", "Ada's phone"]);
    await review(phone.page, "Deposit", "40");
    await expect(agreement(phone.page)).toContainText("Ada's phone, this device");
    await agree(phone.page);
    await expect(status(phone)).toHaveText("Deposited 40 USDC");
    await expect(held(laptop.page, "Ready to deposit")).toHaveText("60 USDC");
    await expect(laptop.page.locator("li")).toHaveCount(2);
  });
});
