/** The tag in an app made with React, in strict mode: each effect runs twice, and so does each render. */
import { describe } from "vite-plus/test";
import { connect, expect, isFree, test, type Visit } from "./browser.ts";

const html = { app: "react", body: '<div id="app"></div>' } as const;

/** Presses a button of the page as a program does: a panel that is open is over it. */
const press = ({ page }: Visit, name: string) =>
  page.locator("main button", { hasText: name }).dispatchEvent("click");

describe("in React", () => {
  test("the handler of the last render hears that they connected, once", async ({ open }) => {
    const visit = await open(html);
    const { hand, page } = visit;
    await page.getByRole("button", { name: "Put in the basket" }).click({ clickCount: 2 });
    await expect(page.getByRole("button", { name: "Connect wallet" })).toHaveCount(1);
    await connect(visit);
    expect(await hand(({ said }) => said)).toEqual(["1 account, 2 in the basket", "connected"]);
    // a render around it says nothing, and changes nothing
    await press(visit, "Put in the basket");
    await page.waitForTimeout(300);
    await expect(page.getByRole("button", { name: "0xf39F" })).toBeVisible();
    expect(await hand(({ said }) => said)).toHaveLength(2);
  });

  test("a tag that moves with its list open keeps it", async ({ open }) => {
    const visit = await open(html);
    const { hand, page } = visit;
    await page.getByRole("button", { name: "Connect wallet" }).click();
    const list = page.getByRole("dialog");
    await list.getByRole("button", { name: "MetaMask" }).click();
    await expect(list).toContainText("Confirm in MetaMask");
    await press(visit, "Move the wallet");
    await expect(page.locator("header > :last-child")).toHaveJSProperty(
      "localName",
      "ethect-wallet",
    );
    await expect(list).toContainText("Confirm in MetaMask");
    await hand(({ metamask }) => metamask.yes());
    await expect(list).toBeHidden();
    await expect(page.getByRole("button", { name: "0xf39F" })).toBeVisible();
    await expect.poll(() => isFree(page)).toBe(true);
  });

  test("a tag that is taken away with its list open frees the page, and can come back", async ({
    open,
  }) => {
    const visit = await open(html);
    const { page } = visit;
    await page.getByRole("button", { name: "Connect wallet" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    // sooner, it is a menu that closes with the press: the list stays, without the tag
    await page.waitForTimeout(1100);
    await press(visit, "Show the wallet or not");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect.poll(() => isFree(page)).toBe(true);
    await page.getByRole("button", { name: "Show the wallet or not" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await connect(visit);
    await expect(page.getByRole("button", { name: "0xf39F" })).toBeVisible();
  });

  test("an attribute that React changes is read again", async ({ open }) => {
    const visit = await open(html);
    const { page } = visit;
    await page.getByRole("button", { name: "Français" }).click();
    await page.getByRole("button", { name: "Connecter un portefeuille" }).click();
    await expect(page.getByRole("dialog", { name: "Connecter un portefeuille" })).toBeVisible();
  });
});
