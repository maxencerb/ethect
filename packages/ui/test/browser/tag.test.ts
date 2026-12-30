/** The tag in a page of HTML, on a computer with an extension. */
import { readFileSync } from "node:fs";
import type { Page } from "playwright";
import { describe } from "vite-plus/test";
import { connect, ENGINE, expect, focused, isFree, NEXT, type Open, test } from "./browser.ts";

const hostile = readFileSync(new URL("../../gallery/hostile.css", import.meta.url), "utf8");

/** Many extensions: they are looked for by name. */
const more = () => {
  const provider = { request: () => new Promise(() => {}) };
  for (const [at, name] of ["Ambire", "Frame", "Ledger", "Phantom", "Taho", "Zerion"].entries()) {
    const info = { uuid: `${at}`, name, rdns: `app.${at}`, icon: "data:image/svg+xml,<svg/>" };
    window.dispatchEvent(
      new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }),
    );
  }
};

describe("the list", () => {
  test("connects an extension: a press, a wallet, a yes", async ({ open }) => {
    const { hand, page } = await open();
    await page.getByRole("button", { name: "Connect wallet" }).click();
    const list = page.getByRole("dialog", { name: "Connect wallet" });
    await expect(list).toBeVisible();
    await list.getByRole("button", { name: "MetaMask" }).click();
    await expect
      .poll(() => hand(({ metamask }) => metamask.asked))
      .toEqual(["eth_requestAccounts"]);
    await expect(list.or(page.getByRole("dialog"))).toContainText("Confirm in MetaMask");
    await hand(({ metamask }) => metamask.yes());
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("button", { name: "0xf39F" })).toBeFocused();
    await expect(page.getByRole("status").first()).toContainText("MetaMask");
    expect(await hand(({ said }) => said)).toEqual(["connected"]);
    expect(await isFree(page)).toBe(true);
  });

  for (const [how, close] of [
    ["Escape", (page) => page.keyboard.press("Escape")],
    ["a press outside", (page) => page.mouse.click(30, 700)],
    ["the cross", (page) => page.getByRole("button", { name: "Close" }).click()],
  ] satisfies ReadonlyArray<[string, (page: Parameters<typeof focused>[0]) => Promise<void>]>) {
    test(`${how} closes it, and gives the page back`, async ({ open }) => {
      const { page } = await open();
      const button = page.getByRole("button", { name: "Connect wallet" });
      await button.click();
      await expect(page.getByRole("dialog")).toBeVisible();
      expect(await isFree(page)).toBe(false);
      // one that comes sooner is the second press of a double one
      await page.waitForTimeout(600);
      await close(page);
      await expect(page.getByRole("dialog")).toBeHidden();
      await expect(button).toBeFocused();
      await expect.poll(() => isFree(page)).toBe(true);
    });
  }

  test("keeps what is on it for as long as it is seen to close", async ({ open }) => {
    const { page } = await open();
    await page.getByRole("button", { name: "Connect wallet" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.waitForTimeout(600);
    const seen = await page.evaluate(async () => {
      const root = document.querySelector("ethect-wallet")!.shadowRoot!;
      const list = root.querySelector<HTMLElement>("[role=dialog]")!;
      list.querySelector<HTMLElement>("[aria-label=Close]")!.click();
      const texts: Array<string | null> = [];
      while (list.isConnected) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        if (list.isConnected) texts.push(list.textContent);
      }
      return texts;
    });
    expect(seen.length).toBeGreaterThan(3);
    expect(seen.every((text) => text?.includes("MetaMask"))).toBe(true);
  });

  test("stays with the Escape that ends a word of a Japanese keyboard", async ({ open }) => {
    const { page } = await open();
    await page.evaluate(more);
    await page.getByRole("button", { name: "Connect wallet" }).click();
    const list = page.getByRole("dialog");
    await list.getByRole("button", { name: "All wallets" }).click();
    const field = list.getByRole("searchbox");
    await expect(field).toBeVisible();
    await field.evaluate((field) => {
      const init = { key: "Escape", isComposing: true, bubbles: true, composed: true };
      field.dispatchEvent(new KeyboardEvent("keydown", init));
    });
    await page.waitForTimeout(300);
    await expect(field).toBeVisible();
  });

  test("keeps the keyboard: Tab goes round in it", async ({ open }) => {
    const { page } = await open({ body: "<a href='#'>before</a><ethect-wallet></ethect-wallet>" });
    await page.getByRole("button", { name: "Connect wallet" }).press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect.poll(() => focused(page)).toBe("Connect wallet");
    const seen = new Set<string>();
    for (let at = 0; at < 20; at++) {
      await page.keyboard.press(NEXT);
      seen.add(await focused(page));
    }
    expect([...seen].join()).toMatch(/Close.*MetaMask.*Coinbase.*WalletConnect.*wallet/);
    expect(seen).not.toContain("before");
    expect(seen).not.toContain("");
  });

  test("closed while the extension is asked, the button waits, and takes the yes", async ({
    open,
  }) => {
    const { hand, page } = await open();
    await page.getByRole("button", { name: "Connect wallet" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "MetaMask" }).click();
    await expect(page.getByRole("dialog")).toContainText("Confirm in MetaMask");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("button", { name: "Connecting" })).toBeFocused();
    await hand(({ metamask }) => metamask.yes());
    await expect(page.getByRole("button", { name: "0xf39F" })).toBeFocused();
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  test("a double press leaves it open: on the button, and on a row that makes it smaller", async ({
    open,
  }) => {
    const { page } = await open();
    await page.getByRole("button", { name: "Connect wallet" }).dblclick();
    const list = page.getByRole("dialog");
    await expect(list).toBeVisible();
    await page.waitForTimeout(700);
    await list.getByRole("button", { name: "I don’t have a wallet" }).dblclick();
    await expect(list).toContainText("What’s a wallet?");
    await page.waitForTimeout(700);
    await expect(list).toBeVisible();
    // one press beside it closes it
    await page.mouse.click(5, 5);
    await expect(list).toBeHidden();
  });
});

describe("the account", () => {
  test("has a panel that goes to another network and comes back, and that leaves", async ({
    open,
  }) => {
    const visit = await open();
    const { hand, page } = visit;
    await connect(visit);
    await page.getByRole("button", { name: "0xf39F" }).click();
    const account = page.getByRole("dialog", { name: "Account" });
    await expect(account).toContainText("1 ETH");
    await expect(account.getByRole("listitem")).toHaveText(["One approval for several steps"]);
    await account.getByRole("button", { name: "Ethereum" }).click();
    const networks = page.getByRole("dialog", { name: "Switch network" });
    await networks.getByRole("button", { name: "Base" }).click();
    await expect
      .poll(() => hand(({ metamask }) => metamask.asked))
      .toEqual(["wallet_switchEthereumChain"]);
    await hand(({ metamask }) => metamask.yes());
    await expect(account.getByRole("button", { name: "Base" })).toBeVisible();
    await account.getByRole("button", { name: "Disconnect" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("button", { name: "Connect wallet" })).toBeFocused();
    expect(await hand(({ said }) => said)).toEqual([
      "connected",
      "switchednetwork",
      "disconnected",
    ]);
    await expect.poll(() => isFree(page)).toBe(true);
  });
});

describe("the focus", () => {
  /** What shows on the element that has the focus. */
  const shows = (page: Page) =>
    page.evaluate(() => {
      let at = document.activeElement!;
      while (at.shadowRoot?.activeElement != null) at = at.shadowRoot.activeElement;
      const { outlineStyle, textDecorationLine } = getComputedStyle(at);
      return { is: at.localName, outline: outlineStyle, line: textDecorationLine };
    });
  const nothing = { outline: "none", line: "none" };

  test("is on the title of what a press opens, and shows on what the keyboard goes to", async ({
    open,
  }) => {
    const { page } = await open();
    const button = page.getByRole("button", { name: "Connect wallet" });
    const list = page.getByRole("dialog", { name: "Connect wallet" });
    // Safari shows it on what a script gives it to, after a press on a button too
    await button.click();
    await expect(list).toBeVisible();
    await expect.poll(() => shows(page)).toEqual({ is: "h2", ...nothing });
    await page.keyboard.press(NEXT);
    expect(await shows(page)).toEqual({ is: "button", outline: "solid", line: "none" });
    await page.waitForTimeout(600);
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();
  });

  test("goes back to a button with no ring, after a press", async ({ open }) => {
    const { page } = await open();
    const button = page.getByRole("button", { name: "Connect wallet" });
    await button.click();
    await page.waitForTimeout(600);
    await page.getByRole("button", { name: "Close" }).click();
    await expect(button).toBeFocused();
    expect(await shows(page)).toEqual({ is: "button", ...nothing });
  });

  test("goes back to the button of the network, once the networks that it opened close", async ({
    open,
  }) => {
    const visit = await open();
    const { page } = visit;
    await connect(visit);
    await page.getByRole("button", { name: "Switch network" }).press("Enter");
    await expect(page.getByRole("dialog", { name: "Switch network" })).toBeVisible();
    await page.waitForTimeout(600);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect.poll(() => focused(page)).toMatch(/Switch network$/);
  });

  test("is on the title of the account again, after its networks", async ({ open }) => {
    const visit = await open();
    const { page } = visit;
    await connect(visit);
    await page.getByRole("button", { name: "0xf39F" }).click();
    const panel = page.getByRole("dialog");
    await panel.getByRole("button", { name: "Network" }).click();
    await expect.poll(() => focused(page)).toBe("Switch network");
    await panel.getByRole("button", { name: "Back" }).click();
    await expect.poll(() => focused(page)).toBe("Account");
  });
});

describe("two tags in a page", () => {
  const both = "<nav><ethect-wallet></ethect-wallet></nav><ethect-wallet></ethect-wallet>";

  test("say the same, and one of them shows what waits", async ({ open }) => {
    const { hand, page } = await open({ body: both });
    await expect(page.getByRole("button", { name: "Connect wallet" })).toHaveCount(2);
    await page.getByRole("button", { name: "Connect wallet" }).first().click();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await page.getByRole("dialog").getByRole("button", { name: "MetaMask" }).click();
    await expect.poll(() => hand(({ metamask }) => metamask.asked)).toHaveLength(1);
    await hand(({ metamask }) => metamask.yes());
    await expect(page.getByRole("button", { name: "0xf39F" })).toHaveCount(2);
    await hand((hand) => hand.sign());
    await expect(page.getByText("Review the message in MetaMask")).toHaveCount(1);
    await hand(({ metamask }) => metamask.yes());
    await expect(page.getByText("Review the message in MetaMask")).toHaveCount(0);
    expect(await hand(({ said }) => said.at(-1))).toBe("sign: 0x5a5a");
  });

  test("a program opens the one that the person sees", async ({ open }) => {
    const { hand, page } = await open({ body: both, head: "<style>nav{display:none}</style>" });
    await expect(page.getByRole("button", { name: "Connect wallet" })).toHaveCount(1);
    await hand((hand) => hand.open("wallets"));
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    // the menu is there now, and the other is behind it
    await page.addStyleTag({
      content: "nav{display:block!important} nav ~ ethect-wallet{visibility:hidden}",
    });
    await hand((hand) => hand.open("wallets"));
    await expect(page.locator("nav").getByRole("dialog")).toBeVisible();
  });
});

describe("a tag that moves", () => {
  const body = "<header><ethect-wallet></ethect-wallet></header><footer></footer>";
  for (const how of ["append", "moveBefore"] as const) {
    // Safari has no `moveBefore`
    test.skipIf(how === "moveBefore" && ENGINE === "webkit")(
      `keeps what it shows: ${how}`,
      async ({ open }) => {
        const { hand, page } = await open({ body });
        await page.getByRole("button", { name: "Connect wallet" }).click();
        await page.getByRole("dialog").getByRole("button", { name: "MetaMask" }).click();
        await expect(page.getByRole("dialog")).toContainText("Confirm in MetaMask");
        await page.evaluate((how) => {
          const footer = document.querySelector("footer") as HTMLElement & {
            moveBefore: (node: Node, before: Node | null) => void;
          };
          const tag = document.querySelector("ethect-wallet")!;
          if (how === "append") footer.append(tag);
          else footer.moveBefore(tag, null);
        }, how);
        await page.waitForTimeout(300);
        const list = page.locator("footer").getByRole("dialog");
        await expect(list).toContainText("Confirm in MetaMask");
        // it is over the page, and can be pressed
        await list.getByRole("button", { name: "Choose another wallet" }).click();
        await expect(list.getByRole("button", { name: "Rainbow" })).toBeVisible();
        await hand(({ metamask }) => metamask.yes());
        await expect(page.getByRole("dialog")).toBeHidden();
        await expect(page.getByRole("button", { name: "0xf39F" })).toBeVisible();
        await expect.poll(() => isFree(page)).toBe(true);
        expect(await hand(({ said }) => said)).toEqual(["connected"]);
      },
    );
  }

  test("taken away with its list open, it leaves the page as it was", async ({ open }) => {
    const { page } = await open({ body });
    await page.getByRole("button", { name: "Connect wallet" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    // one that goes sooner is in a menu that closes with the press
    await page.waitForTimeout(1100);
    await page.evaluate(() => document.querySelector("ethect-wallet")!.remove());
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect.poll(() => isFree(page)).toBe(true);
  });
});

describe("a layer that is built again", () => {
  test("hears nothing of the page any more, once it is released", async ({ open }) => {
    const head = `<script>
      const add = EventTarget.prototype.addEventListener;
      const signals = [];
      EventTarget.prototype.addEventListener = function (type, listener, options) {
        if (this === window && options?.signal) signals.push(options.signal);
        return add.call(this, type, listener, options);
      };
      window.heard = () => signals.filter(({ aborted }) => !aborted).length;
    </script>`;
    const { hand, page } = await open({ head });
    const heard = () => page.evaluate(() => (window as unknown as { heard: () => number }).heard());
    await expect(page.getByRole("button", { name: "Connect wallet" })).toBeVisible();
    const before = await heard();
    expect(before).toBeGreaterThan(0);
    for (let times = 0; times < 3; times++) {
      await hand((hand) => {
        Object.assign(window, { release: hand.again({ show: ["avatar"] }) });
      });
      await page.waitForTimeout(100);
      await hand(() => (window as unknown as { release: () => void }).release());
      await page.waitForTimeout(100);
    }
    expect(await heard()).toBe(before);
  });

  test("draws the tag, and gives it back once it is released", async ({ open }) => {
    const visit = await open();
    const { hand, page } = visit;
    await connect(visit);
    await expect(page.getByText("0xf39F")).toBeVisible();
    await hand((hand) => {
      Object.assign(window, { release: hand.again({ show: ["avatar"] }) });
    });
    await expect(page.getByText("0xf39F")).toBeHidden();
    await expect(page.getByRole("button", { name: "Account" })).toHaveCount(1);
    await hand(() => (window as unknown as { release: () => void }).release());
    await expect(page.getByText("0xf39F")).toBeVisible();
    await page.getByRole("button", { name: "0xf39F" }).click();
    await expect(page.getByRole("dialog")).toContainText("Disconnect");
  });
});

describe("the page around it", () => {
  test("changes the language and the attributes as it goes", async ({ open }) => {
    const { page } = await open({ lang: "fr-CA" });
    await expect(page.getByRole("button", { name: "Connecter un portefeuille" })).toBeVisible();
    await page.evaluate(() => document.documentElement.setAttribute("lang", "en"));
    await expect(page.getByRole("button", { name: "Connect wallet" })).toBeVisible();
    await page.evaluate(() => {
      document.querySelector("ethect-wallet")!.setAttribute("locale", "fr");
    });
    await expect(page.getByRole("button", { name: "Connecter un portefeuille" })).toBeVisible();
  });

  test("has no say in the shadow root, however hostile its CSS is", async ({ open }) => {
    const size = async (head: string) => {
      const visit = await open({ head });
      const { page } = visit;
      await page.getByRole("button", { name: "Connect wallet" }).click();
      const list = page.getByRole("dialog");
      await expect(list).toBeVisible();
      await page.waitForTimeout(400);
      const { height, width } = (await list.boundingBox())!;
      await page.keyboard.press("Escape");
      await expect(list).toBeHidden();
      await connect(visit);
      return { height: Math.round(height), width: Math.round(width) };
    };
    // the font is the one thing that is the page's
    const calm = "<style>body{font-family:monospace}</style>";
    const angry = `<style>${hostile} body{font-family:monospace}</style>`;
    expect(await size(angry)).toEqual(await size(calm));
  });

  test("may allow nothing but its own scripts and styles", async ({ open }) => {
    const visit = await open(
      {},
      {
        headers: {
          "content-security-policy":
            "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; require-trusted-types-for 'script'; trusted-types 'none'",
        },
      },
    );
    // what the browser refuses is an error in the console, which fails the test
    await connect(visit);
    await visit.page.getByRole("button", { name: "0xf39F" }).click();
    await expect(visit.page.getByRole("dialog")).toContainText("1 ETH");
  });

  test("says whether it is dark, and not the computer of the person", async ({ open }) => {
    const surface = async (scheme: string) => {
      const head = `<style>:root { color-scheme: ${scheme} }</style>`;
      const { page } = await open({ head }, { colorScheme: "dark" });
      await page.getByRole("button", { name: "Connect wallet" }).click();
      const list = page.getByRole("dialog");
      await expect(list).toBeVisible();
      return list.evaluate((element) => getComputedStyle(element).backgroundColor);
    };
    expect(await surface("normal")).toBe("rgb(255, 255, 255)");
    expect(await surface("light dark")).toBe("rgb(29, 28, 48)");
    expect(await surface("dark")).toBe("rgb(29, 28, 48)");
  });

  test("in Arabic an arrow goes the other way, and no letter is pushed on the next", async ({
    open,
  }) => {
    const style = async (body: string) => {
      const { page } = await open({ body });
      await page.locator("ethect-wallet button").first().click();
      const row = page.getByRole("dialog").getByRole("button").last();
      await expect(row).toBeVisible();
      return row.evaluate((button) => {
        const { transform } = getComputedStyle(button.querySelector('[data-icon="forward"]')!);
        return {
          transform,
          spacing: Number.parseFloat(getComputedStyle(button).letterSpacing) || 0,
        };
      });
    };
    expect(await style('<ethect-wallet locale="ar"></ethect-wallet>')).toEqual({
      transform: "matrix(-1, 0, 0, 1, 0, 0)",
      spacing: 0,
    });
    const english = await style("<ethect-wallet></ethect-wallet>");
    expect(english.transform).toBe("matrix(1, 0, 0, 1, 0, 0)");
    expect(english.spacing).toBeLessThan(0);
  });

  test("a header with little room cuts the name of a network, and is no wider for it", async ({
    open,
  }) => {
    const visit = await open(
      {
        head: "<style>header{display:flex;justify-content:space-between}</style>",
        body: "<header><h1>Orchard</h1><ethect-wallet network-button='name'></ethect-wallet></header>",
      },
      { viewport: { width: 320, height: 640 } },
    );
    await connect(visit);
    await visit.hand(({ metamask }) => metamask.goes(42_161));
    const { page } = visit;
    await expect(page.locator("header").getByRole("button", { name: "network" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });
});

describe("a tablet whose keyboard is open", () => {
  /** The page keeps its height, and less of it is seen. */
  const keyboard = (height: number) => {
    Object.defineProperty(visualViewport!, "height", { value: innerHeight - height });
    visualViewport!.dispatchEvent(new Event("resize"));
  };

  test("the last wallet of the list is over the keyboard, once they scroll to it", async ({
    open,
  }) => {
    const seen = 380;
    const { page } = await open({}, { viewport: { width: 1080, height: 780 }, hasTouch: true });
    await page.evaluate(more);
    await page.getByRole("button", { name: "Connect wallet" }).tap();
    const list = page.getByRole("dialog");
    await list.getByRole("button", { name: "All wallets" }).tap();
    await list.getByRole("searchbox").tap();
    await page.evaluate(keyboard, 780 - seen);
    // Safari zooms into a field whose text is smaller.
    const size = (field: Element) => Number.parseFloat(getComputedStyle(field).fontSize);
    expect(await list.getByRole("searchbox").evaluate(size)).toBeGreaterThanOrEqual(16);
    const last = list.getByRole("button", { name: "Zerion" });
    const bottom = async () => {
      await last.scrollIntoViewIfNeeded();
      const box = await last.boundingBox();
      return box!.y + box!.height;
    };
    await expect.poll(bottom).toBeLessThan(seen);
  });
});

describe("a phone", () => {
  const phone = (width: number, height: number) => ({
    viewport: { width, height },
    hasTouch: true,
    colorScheme: "light" as const,
  });

  test("on its side shows the wallets whole, and no mountain over them", async ({ open }) => {
    const { page } = await open({}, phone(568, 270));
    await page.getByRole("button", { name: "Connect wallet" }).tap();
    const row = page.getByRole("dialog").getByRole("button", { name: "MetaMask" });
    await expect(row).toBeInViewport({ ratio: 1 });
    const last = page.getByRole("dialog").getByRole("button", { name: "I don’t have a wallet" });
    await expect(last).toBeInViewport({ ratio: 1 });
  });

  test("has a button that a finger finds, whatever its height is in the design", async ({
    open,
  }) => {
    const { page } = await open(
      { body: `<ethect-wallet style="--ethect-button-height: 32px"></ethect-wallet>` },
      phone(390, 844),
    );
    const button = page.getByRole("button", { name: "Connect wallet" });
    await expect.poll(async () => (await button.boundingBox())!.height).toBe(48);
  });
});

// Playwright moves a finger in Chromium alone
test.skipIf(ENGINE !== "chromium")(
  "no finger drags away a dialog in the middle of the screen",
  async ({ open }) => {
    const { page } = await open({}, { viewport: { width: 1080, height: 780 }, hasTouch: true });
    await page.getByRole("button", { name: "Connect wallet" }).tap();
    const list = page.getByRole("dialog");
    await expect(list).toBeVisible();
    await page.waitForTimeout(600);
    const { width, x, y } = (await list.boundingBox())!;
    const session = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", by?: number) =>
      session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: by === undefined ? [] : [{ x: x + width / 2, y: y + 20 + by }],
      });
    await touch("touchStart", 0);
    for (let by = 20; by <= 300; by += 40) await touch("touchMove", by);
    expect((await list.boundingBox())!.y).toBe(y);
    await touch("touchEnd");
    await page.waitForTimeout(600);
    await expect(list).toBeVisible();
  },
);

describe("a dialog of the page that opens over the list", () => {
  /** The person picks MetaMask in the list, and a dialog opens over it, that was there or is new. */
  const over = async (open: Open, dialog: string, isThere: boolean, head = "") => {
    const visit = await open({
      head,
      body: `<ethect-wallet></ethect-wallet>${isThere ? dialog : ""}`,
    });
    const { page } = visit;
    await page.getByRole("button", { name: "Connect wallet" }).click();
    const list = page.locator("ethect-wallet").getByRole("dialog");
    await list.getByRole("button", { name: "MetaMask" }).click();
    await expect(list).toContainText("Confirm in MetaMask");
    await page.mouse.move(0, 0);
    await page.evaluate((dialog) => {
      const at = document.getElementById("over");
      if (at === null) document.body.insertAdjacentHTML("beforeend", dialog);
      (document.getElementById("over") as HTMLDialogElement).showModal();
    }, dialog);
    return { ...visit, list };
  };

  for (const isThere of [true, false]) {
    const which = isThere ? "that was in the page" : "that comes with it";
    test(`can be pressed, one ${which}: the list closes, and the wallet is still asked`, async ({
      open,
    }) => {
      const { hand, list, page } = await over(
        open,
        `<dialog id="over"><button onclick="over.close()">Stay signed in</button></dialog>`,
        isThere,
      );
      await page.getByRole("button", { name: "Stay signed in" }).click();
      await expect(page.locator("#over")).toBeHidden();
      await expect(list).toBeHidden();
      await expect.poll(() => isFree(page)).toBe(true);
      await hand(({ metamask }) => metamask.yes());
      await expect(page.getByRole("button", { name: "0xf39F" })).toBeVisible();
    });
  }

  test("can be pressed in a corner, with a place for its errors", async ({ open }) => {
    // the mouse is not on it, and it is not over the list: only that it opens tells of it
    const { hand, list, page } = await over(
      open,
      `<dialog id="over" style="margin: 0"><p role="alert"></p><button onclick="over.close()">Approve</button></dialog>`,
      false,
    );
    await expect(list).toBeHidden();
    await page.getByRole("button", { name: "Approve" }).click();
    await expect(page.locator("#over")).toBeHidden();
    await hand(({ metamask }) => metamask.yes());
    await expect(page.getByRole("button", { name: "0xf39F" })).toBeVisible();
  });

  test("can be pressed when it opens as the person is in another window", async ({ open }) => {
    // the page is told of no focus then
    const head = `<script>
      addEventListener("focusin", (event) => {
        if (event.target.closest?.("#over")) event.stopImmediatePropagation();
      }, true);
    </script>`;
    const { list, page } = await over(
      open,
      `<dialog id="over" style="margin: 0"><button onclick="over.close()">Approve</button></dialog>`,
      false,
      head,
    );
    await expect(list).toBeHidden();
    await page.getByRole("button", { name: "Approve" }).click();
    await expect(page.locator("#over")).toBeHidden();
  });

  test("leaves the list there when nothing keeps it from being pressed", async ({ open }) => {
    // a wallet that asks in the page may say its window aloud
    const { hand, list, page } = await over(
      open,
      `<dialog id="over" aria-live="assertive"><button onclick="over.close()">Reject</button></dialog>`,
      false,
    );
    await page.getByRole("button", { name: "Reject" }).click();
    await expect(page.locator("#over")).toBeHidden();
    await hand(({ metamask }) => metamask.no());
    await expect(list).toContainText("Not approved in MetaMask");
    await list.getByRole("button", { name: "Try again" }).click();
    await expect.poll(() => hand(({ metamask }) => metamask.asked)).toHaveLength(1);
  });
});

describe("a wallet that asks in the page, over the list", () => {
  type Window = "open" | "closed" | "popover";
  /**
   * The person picks MetaMask, whose window is in the middle of the page: a dialog in a shadow root, or
   * a popover. It is all button, and says yes. It was in the page before, or is new.
   */
  const asks = async (
    open: Open,
    what: Window,
    isThere: boolean,
    place = "margin: auto; inset: 0",
  ) => {
    const visit = await open();
    const { page } = visit;
    await page.evaluate(
      ([what, isThere, place]) => {
        const make = () => {
          const host = document.createElement("div");
          document.body.append(host);
          const isPopover = what === "popover";
          const box = document.createElement(isPopover ? "div" : "dialog");
          (isPopover ? host : host.attachShadow({ mode: what })).append(box);
          box.innerHTML = `<button style="width: 200px; height: 200px">Approve</button>`;
          box.style.cssText = place;
          if (isPopover) box.popover = "manual";
          box.querySelector("button")!.onclick = () => {
            if (box instanceof HTMLDialogElement) box.close();
            else box.hidePopover();
            window.hand.metamask.yes();
          };
          return () => (box instanceof HTMLDialogElement ? box.showModal() : box.showPopover());
        };
        const show = isThere ? make() : () => make()();
        Object.assign(window, { show });
      },
      [what, isThere, place] as const,
    );
    await page.getByRole("button", { name: "Connect wallet" }).click();
    const list = page.locator("ethect-wallet").getByRole("dialog");
    await list.getByRole("button", { name: "MetaMask" }).click();
    await expect(list).toContainText("Confirm in MetaMask");
    // nobody touches the mouse: that the dialog takes the focus is enough
    await page.mouse.move(0, 0);
    await page.evaluate(() => (window as unknown as { show: () => void }).show());
    // a mouse: what is under it is what the person has, whatever the page says of it
    const press = () => page.mouse.click(640, 400);
    return { ...visit, list, press };
  };

  for (const root of ["open", "closed"] as const) {
    for (const isThere of [true, false]) {
      const which = isThere ? "that was in the page" : "that comes with it";
      test(`can be answered in a dialog of a shadow root (${root}), one ${which}`, async ({
        open,
      }) => {
        const { list, page, press } = await asks(open, root, isThere);
        await expect(list).toBeHidden();
        await press();
        await expect(page.getByRole("button", { name: "0xf39F" })).toBeVisible();
        await expect.poll(() => isFree(page)).toBe(true);
      });
    }
  }

  for (const [what, inside] of [
    ["", ""],
    [", with a place for its errors", `<p role="alert"></p>`],
  ] as const) {
    test(`can be answered in a dialog that it opens as it is asked${what}`, async ({ open }) => {
      const { hand, page } = await open();
      await page.evaluate((inside) => {
        window.addEventListener("eip6963:announceProvider", (event) => {
          const { info, provider } = (event as CustomEvent).detail;
          if (info.name !== "MetaMask") return;
          const { request } = provider;
          provider.request = (one: { readonly method: string }) => {
            const answer = request(one);
            if (one.method === "eth_requestAccounts") {
              const box = document.createElement("dialog");
              box.innerHTML = `${inside}<button style="width: 300px; height: 300px">Approve</button>`;
              box.querySelector("button")!.onclick = () => {
                box.close();
                window.hand.metamask.yes();
              };
              document.body.append(box);
              box.showModal();
              // it draws its window meanwhile
              for (const end = performance.now() + 50; performance.now() < end;);
            }
            return answer;
          };
        });
        window.dispatchEvent(new Event("eip6963:requestProvider"));
      }, inside);
      await page.getByRole("button", { name: "Connect wallet" }).click();
      const list = page.locator("ethect-wallet").getByRole("dialog");
      const row = (await list.getByRole("button", { name: "MetaMask" }).boundingBox())!;
      const at = [row.x + row.width / 2, row.y + row.height / 2] as const;
      await page.mouse.move(...at);
      await page.mouse.down();
      // a hand is never still: the mouse is on the dialog before the page hears that it opened
      const moves = Array.from({ length: 30 }, (_, i) => page.mouse.move(at[0] + (i % 3), at[1]));
      await Promise.all([page.mouse.up(), ...moves]);
      await expect.poll(() => hand(({ metamask }) => metamask.asked)).toHaveLength(1);
      await expect(list).toBeHidden();
      await page.mouse.click(640, 390);
      await expect(page.getByRole("button", { name: "0xf39F" })).toBeVisible();
      await expect.poll(() => isFree(page)).toBe(true);
    });
  }

  test("leaves the list there with a popover above it that nobody presses", async ({ open }) => {
    const { list, page } = await asks(open, "popover", false, "margin: 0 auto; inset: 0 0 auto");
    const { x, y } = (await list.boundingBox())!;
    expect(y).toBeGreaterThan(110);
    await page.mouse.move(x + 100, 100, { steps: 3 });
    await page.waitForTimeout(700);
    await expect(list).toBeVisible();
  });

  test("can be answered in a popover beside the list", async ({ open }) => {
    const { list, page } = await asks(open, "popover", false, "margin: 0; inset: 0 auto auto 0");
    // sooner, it is the second press of a double one
    await page.waitForTimeout(600);
    await page.mouse.click(100, 100);
    await expect(list).toBeHidden();
    await page.mouse.click(100, 100);
    await expect(page.getByRole("button", { name: "0xf39F" })).toBeVisible();
  });

  test("does not close the list with a field of the page that takes the focus", async ({
    open,
  }) => {
    const { hand, page } = await open({ body: "<ethect-wallet></ethect-wallet><input id='code'>" });
    // as the list opens too, for half a second
    await page.evaluate(() => {
      const until = performance.now() + 500;
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        document.getElementById("code")!.blur();
        document.getElementById("code")!.focus();
        if (performance.now() < until) port2.postMessage(0);
      };
      port2.postMessage(0);
    });
    await hand((hand) => hand.open("wallets"));
    const list = page.getByRole("dialog");
    await page.waitForTimeout(1200);
    await expect(list).toBeVisible();
    expect(await list.evaluate((list) => list.matches(":focus-within"))).toBe(true);
  });

  test("can be answered in a popover, which the mouse is on", async ({ open }) => {
    const { list, page, press } = await asks(open, "popover", false);
    await page.mouse.move(640, 390);
    await expect(list).toBeHidden();
    await press();
    await expect(page.getByRole("button", { name: "0xf39F" })).toBeVisible();
    await expect.poll(() => isFree(page)).toBe(true);
  });

  test("is not pressed through: what it covers is `Disconnect`", async ({ open }) => {
    const { hand, page } = await open();
    await page.getByRole("button", { name: "Connect wallet" }).click();
    const panel = page.locator("ethect-wallet").getByRole("dialog");
    await panel.getByRole("button", { name: "MetaMask" }).click();
    await expect.poll(() => hand(({ metamask }) => metamask.asked)).toHaveLength(1);
    await hand(({ metamask }) => metamask.yes());
    await expect(panel).toBeHidden();
    await page.getByRole("button", { name: "0xf39F" }).click();
    await hand((hand) => hand.sign());
    await expect.poll(() => hand(({ metamask }) => metamask.asked)).toHaveLength(1);
    // it no longer moves
    const leave = panel.getByRole("button", { name: "Disconnect" });
    await leave.click({ trial: true });
    const { height, width, x, y } = (await leave.boundingBox())!;
    await page.mouse.move(0, 0);
    await page.evaluate(
      ([x, y]) => {
        const box = document.createElement("div");
        box.innerHTML = `<button style="width: 200px; height: 100px">Approve</button>`;
        box.style.cssText = `margin: 0; inset: auto; left: ${x - 100}px; top: ${y - 50}px`;
        box.popover = "manual";
        box.querySelector("button")!.onclick = () => window.hand.metamask.yes();
        document.body.append(box);
        box.showPopover();
      },
      [x + width / 2, y + height / 2] as const,
    );
    await page.mouse.move(x + width / 2 - 5, y + height / 2);
    await expect(panel).toBeHidden();
    await page.mouse.click(x + width / 2, y + height / 2);
    await expect
      .poll(() => hand(({ said }) => said))
      .toEqual(["connected", expect.stringContaining("sign: 0x")]);
  });
});

describe("a menu that closes with the press on its button", () => {
  const menus = {
    "and hides": "this.hidden = true",
    "and hides after a transition": "setTimeout(() => (this.hidden = true), 250)",
    "and is inert out of the screen": "this.inert = true; this.style.translate = '100%'",
    "and leaves the page": "this.remove()",
  };
  for (const [name, close] of Object.entries(menus)) {
    test(`${name}: the list stays, and the page is free after`, async ({ open }) => {
      const { hand, page } = await open({
        body: `<main>Orchard</main><nav onclick="${close}"><ethect-wallet></ethect-wallet></nav>`,
      });
      await page.getByRole("button", { name: "Connect wallet" }).click();
      const list = page.getByRole("dialog", { name: "Connect wallet" });
      await page.waitForTimeout(700);
      await expect(list).toBeVisible();
      await list.getByRole("button", { name: "MetaMask" }).click();
      await expect.poll(() => hand(({ metamask }) => metamask.asked)).toHaveLength(1);
      await hand(({ metamask }) => metamask.yes());
      await expect(list).toBeHidden();
      // that one is the page's own
      await page.evaluate(() => document.querySelector("nav")?.removeAttribute("inert"));
      await expect.poll(() => isFree(page)).toBe(true);
      await expect.poll(() => page.locator("body > div").count()).toBe(0);
    });
  }
});
