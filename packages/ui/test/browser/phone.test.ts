/** A person whose wallet is an app of the phone that shows the page. */
import type { Page } from "playwright";
import { describe } from "vite-plus/test";
import { ENGINE, expect, focused, iPhone, isFree, pressed, test, type Visit } from "./browser.ts";

const body = `<header><ethect-wallet></ethect-wallet></header>
  <main><button onclick="hand.sign()">Pay</button></main>`;

/** The address that the app was opened with holds what it pairs with. */
const pairs = async ({ hand }: Visit, address: string) => {
  const uri = new URL(address).searchParams.get("uri")!;
  await hand(({ phone }, uri) => phone.scan(uri), uri);
  await expect.poll(() => hand(({ phone }) => phone.asked)).toEqual(["connect to Orchard"]);
};

/** They connect Rainbow, from the button. */
const connect = async (visit: Visit) => {
  const { hand, opened, page } = visit;
  await page.getByRole("button", { name: "Connect wallet" }).tap();
  await page.getByRole("dialog").getByRole("button", { name: "Rainbow" }).tap();
  await expect.poll(() => opened).toHaveLength(1);
  await pairs(visit, opened[0]!);
  await hand(({ phone }) => phone.yes());
  await expect(page.getByRole("dialog")).toBeHidden();
};

/**
 * The app asks for a signature once the last tap is long gone. A locator of Playwright counts as a tap
 * when it looks at the page: none does before the link is there.
 */
const laterSigns = async ({ hand, page }: Visit) => {
  await page.waitForTimeout(5500);
  await hand((hand) => hand.sign());
  await page.waitForTimeout(700);
};

const link = ({ page }: Visit) => page.getByRole("link", { name: "Open Rainbow" });
/** The line at the top of a sheet, which says that a finger can take it away. */
const hasHandle = ({ page }: Visit) =>
  page
    .getByRole("dialog")
    .evaluate((sheet) => getComputedStyle(sheet, "::before").content !== "none");
const signed = ({ hand }: Visit) => expect.poll(() => hand(({ said }) => said.at(-1)));
/**
 * They come back from the app, and the answer is there. In a page that is still behind another one,
 * Firefox may give the focus back to nothing as a dialog closes.
 */
const backTo = (page: Page) => page.bringToFront();

describe("a wallet that is an app of the phone", () => {
  test("opens with the tap that picks it, and its link stays", async ({ open }) => {
    const visit = await open({ body }, iPhone);
    const { hand, opened, page } = visit;
    await page.getByRole("button", { name: "Connect wallet" }).tap();
    await page.getByRole("dialog").getByRole("button", { name: "Rainbow" }).tap();
    await expect.poll(() => opened).toHaveLength(1);
    expect(opened[0]).toMatch(/^https:\/\/rnbwapp\.com\/wc\?uri=wc/);
    await expect(link(visit)).toHaveAttribute("href", opened[0]!);
    await link(visit).tap();
    await expect.poll(() => opened).toEqual([opened[0], opened[0]]);
    // closed after the app has it: they may say yes there
    await page.getByRole("button", { name: "Close" }).tap();
    await expect(page.getByRole("button", { name: "Connecting…" })).toBeVisible();
    await pairs(visit, opened[0]!);
    await hand(({ phone }) => phone.yes());
    await expect(page.getByRole("button", { name: "0x19E7" })).toBeVisible();
    await expect.poll(() => isFree(page)).toBe(true);
  });

  // Firefox tells the page nothing of an address that is not a page
  test.skipIf(ENGINE === "firefox")(
    "is told by a scheme when it has no other link",
    async ({ open }) => {
      const { page } = await open({ body }, iPhone);
      await page.evaluate(() => {
        const went: Array<string> = [];
        Object.assign(window, { went });
        // the browser of this test has no such app: what matters is that the page goes there
        (window as unknown as { navigation: EventTarget }).navigation.addEventListener(
          "navigate",
          (event) =>
            void went.push((event as Event & { destination: { url: string } }).destination.url),
        );
      });
      await page.getByRole("button", { name: "Connect wallet" }).tap();
      await page.getByRole("dialog").getByRole("button", { name: "Rabby" }).tap();
      const open_ = page.getByRole("link", { name: "Open Rabby" });
      await expect(open_).toBeVisible();
      const href = await open_.getAttribute("href");
      expect(href).toMatch(/^rabby:\/\//);
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { went: Array<string> }).went))
        .toEqual([href]);
    },
  );
});

describe("a page whose storage is full", () => {
  test("connects it all the same, until it is loaded again", async ({ open }) => {
    const visit = await open({ body }, iPhone);
    const { hand, logged, page } = visit;
    await page.evaluate(() => {
      // other scripts of the site filled it, to the last character
      for (let size = 2 ** 23; size >= 1; size /= 2) {
        try {
          localStorage.setItem(`cache ${size}`, "x".repeat(size));
        } catch {
          // half of it may fit
        }
      }
    });
    await connect(visit);
    await expect(page.getByRole("button", { name: "0x19E7" })).toBeVisible();
    await hand((hand) => hand.sign());
    await expect.poll(() => hand(({ phone }) => phone.asked)).toHaveLength(1);
    await hand(({ phone }) => phone.yes());
    await signed(visit).toBe("sign: 0x1883");
    expect(
      logged.filter((line) => line.includes("localStorage of this page is full")),
    ).toHaveLength(1);
    // the phone has the session still, and the page nothing of it: it asks for another one
    await page.reload();
    await expect(page.getByRole("button", { name: "Connect wallet" })).toBeVisible();
  });
});

describe("a request in the app", () => {
  test("opens it with the tap that asks, and has its link at once", async ({ open }) => {
    const visit = await open({ body }, iPhone);
    const { hand, opened, page } = visit;
    await connect(visit);
    await page.getByRole("button", { name: "Pay" }).tap();
    await expect(link(visit)).toBeVisible({ timeout: 1000 });
    await expect.poll(() => opened).toHaveLength(2);
    await expect(link(visit)).toHaveAttribute("href", opened[1]!);
    // it has a cross, and no finger takes it away
    expect(await hasHandle(visit)).toBe(false);
    await hand(({ phone }) => phone.yes());
    await signed(visit).toBe("sign: 0x1883");
    await expect(link(visit)).toBeHidden();
    await expect.poll(() => focused(page)).toBe(pressed("Pay"));
    expect(await isFree(page)).toBe(true);
  });

  // Playwright's Firefox and Safari open any window, with no tap too
  test.skipIf(ENGINE !== "chromium")("has its link when no tap can open it", async ({ open }) => {
    const visit = await open({ body }, iPhone);
    const { hand, opened } = visit;
    await connect(visit);
    await laterSigns(visit);
    expect(opened).toHaveLength(1);
    await expect(link(visit)).toBeVisible({ timeout: 100 });
    await link(visit).tap();
    await expect.poll(() => opened).toHaveLength(2);
    await hand(({ phone }) => phone.no());
    await signed(visit).toBe("sign: SignerRejected");
  });

  test("is over a panel that is open, and leaves it open", async ({ open }) => {
    const visit = await open({ body }, iPhone);
    const { hand, opened, page } = visit;
    await connect(visit);
    await page.getByRole("button", { name: "0x19E7" }).tap();
    const account = page.getByRole("dialog", { name: "Account" });
    await expect(account).toBeVisible();
    await laterSigns(visit);
    expect(await focused(page)).toBe("Open Rainbow");
    await link(visit).tap();
    await expect.poll(() => opened).toHaveLength(2);
    await page.keyboard.press("Escape");
    await expect(link(visit)).toBeHidden();
    await expect(account).toBeVisible();
    await hand(({ phone }) => phone.yes());
    await signed(visit).toBe("sign: 0x1883");
    await page.keyboard.press("Escape");
    await expect(account).toBeHidden();
    await expect.poll(() => isFree(page)).toBe(true);
  });

  test("is what Escape closes, and not the panel under it, with no focus", async ({ open }) => {
    const visit = await open({ body }, iPhone);
    const { page } = visit;
    await connect(visit);
    await page.getByRole("button", { name: "0x19E7" }).tap();
    const account = page.getByRole("dialog", { name: "Account" });
    await expect(account).toBeVisible();
    await laterSigns(visit);
    await expect(link(visit)).toBeVisible();
    await page.evaluate(() => {
      let at = document.activeElement;
      while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
      (at as HTMLElement).blur();
    });
    expect(await focused(page)).toBe("");
    await page.keyboard.press("Escape");
    await expect(link(visit)).toBeHidden();
    await expect(account).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(account).toBeHidden();
    await expect.poll(() => isFree(page)).toBe(true);
  });

  test("comes with the connection itself, for a page that signs people in", async ({ open }) => {
    const visit = await open({ body }, iPhone);
    const { hand, opened, page } = visit;
    await page.getByRole("button", { name: "Connect wallet" }).tap();
    await page.getByRole("dialog").getByRole("button", { name: "Rainbow" }).tap();
    await expect.poll(() => opened).toHaveLength(1);
    await pairs(visit, opened[0]!);
    // a busy phone draws late: the request is there before the list gave the focus back
    await page.evaluate(() => {
      const draw = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (run) => window.setTimeout(() => draw(run), 100);
    });
    await hand((hand) => {
      document.addEventListener("connected", () => hand.sign(), { once: true });
      hand.phone.yes();
    });
    await expect(link(visit)).toBeVisible();
    await page.waitForTimeout(400);
    const before = opened.length;
    await link(visit).tap();
    await expect.poll(() => opened).toHaveLength(before + 1);
    await backTo(page);
    await hand(({ phone }) => phone.yes());
    await signed(visit).toBe("sign: 0x1883");
    // the button has it once both are gone
    await expect.poll(() => focused(page)).toMatch(/^0x19E7/);
    await expect.poll(() => isFree(page)).toBe(true);
  });

  const hidden = {
    "in a closed menu": () => void (document.querySelector("header")!.hidden = true),
    "behind a dialog of the page": () => {
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      dialog.style.cssText = "position:fixed;inset:20%;background:#fff;pointer-events:auto";
      dialog.append(document.querySelector("main button")!);
      document.querySelector("header")!.setAttribute("aria-hidden", "true");
      document.querySelector("main")!.setAttribute("aria-hidden", "true");
      document.body.style.pointerEvents = "none";
      document.body.append(dialog);
      dialog.querySelector("button")!.focus();
    },
    "taken from the page": () => document.querySelector("header")!.remove(),
  };
  for (const [name, hide] of Object.entries(hidden)) {
    test(`has its link though the button is ${name}`, async ({ open }) => {
      const visit = await open({ body }, iPhone);
      const { hand, opened, page } = visit;
      await connect(visit);
      await page.waitForTimeout(1100);
      await page.evaluate(hide);
      await page.getByRole("button", { name: "Pay" }).tap();
      await expect(link(visit)).toBeVisible({ timeout: 1000 });
      await expect.poll(() => opened).toHaveLength(2);
      await link(visit).tap();
      await expect.poll(() => opened).toHaveLength(3);
      await backTo(page);
      await hand(({ phone }) => phone.yes());
      await signed(visit).toBe("sign: 0x1883");
      await expect(link(visit)).toBeHidden();
      await expect.poll(() => focused(page)).toBe(pressed("Pay"));
    });
  }

  test("that they closed in a page with a menu is said again from the menu", async ({ open }) => {
    const visit = await open({ body }, iPhone);
    const { page } = visit;
    await connect(visit);
    await page.evaluate(() => void (document.querySelector("header")!.hidden = true));
    await page.getByRole("button", { name: "Pay" }).tap();
    await expect(link(visit)).toBeVisible();
    await page.getByRole("button", { name: "Close" }).tap();
    await expect(link(visit)).toBeHidden();
    await page.waitForTimeout(1200);
    await expect(link(visit)).toBeHidden();
    await page.evaluate(() => void (document.querySelector("header")!.hidden = false));
    await page.getByRole("button", { name: "A request waits in Rainbow" }).tap();
    await expect(link(visit)).toBeVisible();
  });
});

// Playwright moves a finger in Chromium alone
test.skipIf(ENGINE !== "chromium")("a swipe down closes the sheet", async ({ open }) => {
  const visit = await open({ body }, iPhone);
  const { page } = visit;
  await page.getByRole("button", { name: "Connect wallet" }).tap();
  const list = page.getByRole("dialog");
  await expect(list).toBeVisible();
  expect(await hasHandle(visit)).toBe(true);
  await page.waitForTimeout(600);
  const { width, x, y } = (await list.boundingBox())!;
  const session = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at: number) =>
    session.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x: x + width / 2, y: at }],
    });
  await touch("touchStart", y + 20);
  for (let by = 20; by <= 300; by += 40) await touch("touchMove", y + 20 + by);
  await touch("touchEnd", 0);
  await expect(list).toBeHidden();
  await expect.poll(() => isFree(page)).toBe(true);
});
