/** Who comes with a browser of 2023, as on a phone that gets no new version. */
import { describe } from "vite-plus/test";
import { connect, ENGINE, expect, iPhone, isFree, test } from "./browser.ts";

const computer = { viewport: { width: 1280, height: 800 }, old: "Safari" } as const;

describe("a browser of 2023", () => {
  test("has the button, connects from it, and leaves", async ({ open }) => {
    const visit = await open({}, computer);
    const { page } = visit;
    expect(await page.evaluate(() => "checkVisibility" in Element.prototype)).toBe(false);
    await connect(visit);
    await page.getByRole("button", { name: "0xf39F" }).click();
    const account = page.getByRole("dialog", { name: "Account" });
    await expect(account).toContainText("1 ETH");
    await account.getByRole("button", { name: "Disconnect" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("button", { name: "Connect wallet" })).toBeFocused();
    await expect.poll(() => isFree(page)).toBe(true);
  });

  test("has a list with colors, over what the page has over itself", async ({ open }) => {
    const { page } = await open(
      {
        body: `<ethect-wallet></ethect-wallet>
          <main style="position: absolute; z-index: 10; inset: 0; top: 60px"><h1>Orchard</h1></main>`,
      },
      computer,
    );
    await page.getByRole("button", { name: "Connect wallet" }).click();
    const list = page.getByRole("dialog", { name: "Connect wallet" });
    await list.getByRole("button", { name: "MetaMask" }).click();
    await expect(list).toHaveCSS("background-color", "rgb(255, 255, 255)");
  });

  test.for(["Safari", "Chrome"] as const)(
    "opens the button that the person sees, for a program: %s",
    async (old, { open }) => {
      const { hand, page } = await open(
        {
          body: `<header><ethect-wallet id="header"></ethect-wallet></header>
          <nav style="display: none"><ethect-wallet id="menu"></ethect-wallet></nav>
          <nav style="visibility: hidden"><ethect-wallet id="closed"></ethect-wallet></nav>`,
        },
        { ...computer, old },
      );
      await hand((hand) => void hand.connect());
      await expect(page.locator("#header").getByRole("dialog")).toBeVisible();
      await expect(page.locator("#menu, #closed").getByRole("dialog")).toHaveCount(0);
    },
  );

  test("has the list of a program in a page with no button", async ({ open }) => {
    const { hand, page } = await open({ body: "<main><button>Pay</button></main>" }, computer);
    await page.getByRole("button", { name: "Pay" }).focus();
    await hand((hand) => void hand.connect());
    const list = page.getByRole("dialog", { name: "Connect wallet" });
    await expect(list).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();
    expect(await hand(({ said }) => said)).toEqual(["connect: SignerRejected"]);
    await expect.poll(() => isFree(page)).toBe(true);
  });

  test("holds the page still behind a list, where the person left it", async ({ open }) => {
    const { page } = await open(
      {
        head: `<style>header { position: fixed; top: 0 } main { height: 4000px }</style>`,
        body: `<header>
            <ethect-wallet id="first"></ethect-wallet><ethect-wallet id="second"></ethect-wallet>
          </header>
          <main>Orchard</main>`,
      },
      computer,
    );
    const at = () => page.evaluate(() => scrollY);
    await page.evaluate(() => scrollTo(0, 500));
    await page.locator("#first").getByRole("button", { name: "Connect wallet" }).click();
    const lists = page.getByRole("dialog", { name: "Connect wallet" });
    await expect(lists).toBeVisible();
    await page.mouse.move(5, 700);
    await page.mouse.wheel(0, 300);
    expect(await at()).toBe(500);
    // another one opens as this one goes away
    await page.keyboard.press("Escape");
    await page.locator("#second").getByRole("button", { name: "Connect wallet" }).click();
    await expect(page.locator("#second").getByRole("dialog")).toBeVisible();
    await expect(lists).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(lists).toHaveCount(0);
    await expect.poll(() => isFree(page)).toBe(true);
    expect(await at()).toBe(500);
    await page.mouse.wheel(0, 300);
    await expect.poll(at).toBe(800);
  });

  // Playwright's Firefox has no phone
  test.skipIf(ENGINE === "firefox")("opens the wallet of a phone", async ({ open }) => {
    const { opened, page } = await open({}, { ...iPhone, old: "Safari" });
    await page.getByRole("button", { name: "Connect wallet" }).tap();
    await page.getByRole("dialog").getByRole("button", { name: "Rainbow" }).tap();
    await expect.poll(() => opened).toHaveLength(1);
    await expect(page.getByRole("link", { name: "Open Rainbow" })).toHaveAttribute(
      "href",
      opened[0]!,
    );
  });
});
