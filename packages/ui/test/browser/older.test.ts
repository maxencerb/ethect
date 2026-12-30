/** Who comes with a browser of the summer of 2023, as on a phone that gets no new version. */
import { describe } from "vite-plus/test";
import { connect, ENGINE, expect, iPhone, isFree, test } from "./browser.ts";

const computer = { viewport: { width: 1280, height: 800 }, isOld: true };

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

  test("opens the button that the person sees, for a program", async ({ open }) => {
    const { hand, page } = await open(
      {
        body: `<nav style="display: none"><ethect-wallet id="menu"></ethect-wallet></nav>
          <nav style="visibility: hidden"><ethect-wallet id="closed"></ethect-wallet></nav>
          <header><ethect-wallet id="header"></ethect-wallet></header>`,
      },
      computer,
    );
    await hand((hand) => void hand.connect());
    await expect(page.locator("#header").getByRole("dialog")).toBeVisible();
    await expect(page.locator("#menu, #closed").getByRole("dialog")).toHaveCount(0);
  });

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

  // Playwright's Firefox has no phone
  test.skipIf(ENGINE === "firefox")("opens the wallet of a phone", async ({ open }) => {
    const { opened, page } = await open({}, { ...iPhone, isOld: true });
    await page.getByRole("button", { name: "Connect wallet" }).tap();
    await page.getByRole("dialog").getByRole("button", { name: "Rainbow" }).tap();
    await expect.poll(() => opened).toHaveLength(1);
    await expect(page.getByRole("link", { name: "Open Rainbow" })).toHaveAttribute(
      "href",
      opened[0]!,
    );
  });
});
