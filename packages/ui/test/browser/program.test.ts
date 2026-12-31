/** A program of the page that needs a wallet, wherever the page is when it asks. */
import { describe } from "vite-plus/test";
import type { Page } from "playwright";
import { expect, focused, isFree, test, type Visit } from "./browser.ts";

/** The person picks MetaMask in the list that is open, and says yes. */
const yes = async (page: Page, hand: Visit["hand"]) => {
  await page.getByRole("dialog").getByRole("button", { name: "MetaMask" }).click();
  await expect.poll(() => hand(({ metamask }) => metamask.asked)).toHaveLength(1);
  await hand(({ metamask }) => metamask.yes());
  await expect(page.getByRole("dialog")).toBeHidden();
};

describe("a page with no button", () => {
  const body = "<main><button>Pay</button></main>";

  test("has the list while a program asks for it, and nothing after", async ({ open }) => {
    const { hand, page } = await open({ body });
    await page.getByRole("button", { name: "Pay" }).focus();
    await hand((hand) => void hand.connect());
    const list = page.getByRole("dialog", { name: "Connect wallet" });
    await expect(list).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();
    expect(await hand(({ said }) => said)).toEqual(["connect: SignerRejected"]);
    await expect.poll(() => page.evaluate(() => document.body.children.length)).toBe(1);
    await expect.poll(() => focused(page)).toBe("Pay");
    expect(await isFree(page)).toBe(true);
  });

  test("moves nothing of the page, and is not moved by what the page adds", async ({ open }) => {
    const head = "<style>body { display: grid; gap: 40px }</style>";
    const { hand, page } = await open({ body, head });
    const height = () => page.evaluate(() => document.body.offsetHeight);
    const before = await height();
    await hand((hand) => void hand.connect());
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect.poll(() => focused(page)).toBe("Connect wallet");
    expect(await height()).toBe(before);
    await page.evaluate(() => {
      const toast = document.createElement("output");
      toast.style.position = "fixed";
      document.body.append(toast);
    });
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => document.body.lastElementChild!.localName)).toBe("output");
    expect(await focused(page)).toBe("Connect wallet");
  });

  test("connects, and the program goes on", async ({ open }) => {
    const { hand, page } = await open({ body });
    await page.getByRole("button", { name: "Pay" }).focus();
    await hand((hand) => void hand.connect());
    await page.getByRole("dialog").getByRole("button", { name: "MetaMask" }).click();
    await expect.poll(() => hand(({ metamask }) => metamask.asked)).toHaveLength(1);
    await hand(({ metamask }) => metamask.yes());
    await expect
      .poll(() => hand(({ said }) => said))
      .toContain("connect: 0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.body.children.length)).toBe(1);
    await expect.poll(() => focused(page)).toBe("Pay");
  });

  test("has the list until it has faded", async ({ open }) => {
    const { hand, page } = await open({ body });
    await hand((hand) => void hand.connect());
    // closed as it comes, it has nothing to fade from
    await expect(page.locator(".ethect-popup")).toHaveCSS("opacity", "1");
    // an element that goes in the middle of a transition is never told that it ended
    await page.evaluate(() => {
      const ended: Array<string> = [];
      Object.assign(window, { ended });
      const { shadowRoot } = document.querySelector("body > div")!;
      const popup = shadowRoot!.querySelector<HTMLElement>(".ethect-popup")!;
      popup.addEventListener("transitionend", (event) => {
        if (event.target === popup) ended.push(event.propertyName);
      });
    });
    await page.keyboard.press("Escape");
    await expect.poll(() => page.evaluate(() => document.body.children.length)).toBe(1);
    expect(
      await page.evaluate(() => (window as unknown as { ended: Array<string> }).ended),
    ).toContain("opacity");
  });

  test("a program that is interrupted takes its list away", async ({ open }) => {
    const { hand, page } = await open({ body });
    await hand((hand) => {
      const stop = hand.connect();
      Object.assign(window, { stop });
    });
    await expect(page.getByRole("dialog")).toBeVisible();
    await hand(() => (window as unknown as { stop: () => void }).stop());
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.body.children.length)).toBe(1);
    expect(await hand(({ said }) => said)).toEqual(["connect: interrupted"]);
  });
});

describe("the focus, once a list that a program opened is closed", () => {
  const body = "<ethect-wallet></ethect-wallet><main><button>Pay</button></main>";
  const pay = async (page: Page, hand: Visit["hand"]) => {
    await page.getByRole("button", { name: "Pay" }).focus();
    await hand((hand) => void hand.connect());
    const list = page.getByRole("dialog", { name: "Connect wallet" });
    await expect.poll(() => focused(page)).toBe("Connect wallet");
    await expect(list).toBeVisible();
    return list;
  };

  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    test(`is where it was, and not on the button of the wallet (motion: ${reducedMotion})`, async ({
      open,
    }) => {
      const { hand, page } = await open({ body });
      await page.emulateMedia({ reducedMotion });
      const list = await pay(page, hand);
      await page.keyboard.press("Escape");
      await expect(list).toBeHidden();
      await expect.poll(() => focused(page)).toBe("Pay");
      await pay(page, hand);
      await yes(page, hand);
      await expect.poll(() => focused(page)).toBe("Pay");
    });
  }

  test("is on the button of the wallet when what had it cannot take it", async ({ open }) => {
    const { hand, page } = await open({ body });
    await pay(page, hand);
    await page.evaluate(() => document.querySelector("main button")!.toggleAttribute("disabled"));
    await yes(page, hand);
    await expect.poll(() => focused(page)).toMatch(/^0xf39F/);
  });

  test("is on the button of the wallet the next time, which the person presses", async ({
    open,
  }) => {
    const { hand, page } = await open({ body });
    await pay(page, hand);
    await yes(page, hand);
    await expect.poll(() => focused(page)).toBe("Pay");
    const button = page.getByRole("button", { name: "0xf39F" });
    await button.focus();
    expect(await focused(page)).toMatch(/^0xf39F/);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Account" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect.poll(() => focused(page)).toMatch(/^0xf39F/);
  });

  test("is where it was when the program opens another panel meanwhile", async ({ open }) => {
    const { hand, page } = await open({ body });
    await pay(page, hand);
    await yes(page, hand);
    await expect.poll(() => focused(page)).toBe("Pay");
    await hand((hand) => hand.open("account"));
    await expect.poll(() => focused(page)).toBe("Account");
    await hand((hand) => hand.open("networks"));
    await expect(page.getByRole("dialog", { name: "Switch network" })).toBeVisible();
    await expect.poll(() => focused(page)).toBe("Switch network");
    await hand((hand) => hand.close());
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect.poll(() => focused(page)).toBe("Pay");
  });

  test("is not taken from who goes to the button later", async ({ open }) => {
    const { hand, page } = await open({ body });
    await pay(page, hand);
    await page.getByRole("dialog").getByRole("button", { name: "MetaMask" }).click();
    // what the list closes for has the focus: the list gives none back
    await page.evaluate(() => {
      document.body.insertAdjacentHTML("beforeend", "<dialog id='over'><input></dialog>");
      (document.getElementById("over") as HTMLDialogElement).showModal();
    });
    await expect(page.locator("ethect-wallet").getByRole("dialog")).toBeHidden();
    await page.evaluate(() => (document.getElementById("over") as HTMLDialogElement).close());
    const button = page.locator("ethect-wallet [data-final-focus]");
    await expect(page.locator(".ethect-popup")).toHaveCount(0);
    // Playwright's own `focus` does it twice
    await button.evaluate((button) => (button as HTMLElement).focus());
    expect(await focused(page)).not.toBe("Pay");
  });
});

describe("a page that takes the focus once somebody is connected", () => {
  const body = `<ethect-wallet></ethect-wallet><button>Pay</button><input id="amount" aria-label="Amount">`;
  const take = "document.getElementById('amount').focus()";
  /** When it does. */
  const ways = {
    "as it is told": take,
    "in a microtask": `queueMicrotask(() => ${take})`,
    "with the next frame": `requestAnimationFrame(() => ${take})`,
  };
  for (const [name, script] of Object.entries(ways)) {
    for (const who of ["a person", "a program"]) {
      test(`${name}: it keeps it, when ${who} opened the list`, async ({ open }) => {
        const { hand, page } = await open({
          body: `${body}<script>document.addEventListener("connected", () => ${script})</script>`,
        });
        if (who === "a person") {
          await page.getByRole("button", { name: "Connect wallet" }).click();
        } else {
          await page.getByRole("button", { name: "Pay" }).focus();
          await hand((hand) => void hand.connect());
        }
        await yes(page, hand);
        await expect(page.locator(".ethect-popup")).toHaveCount(0);
        expect(await focused(page)).toBe("Amount");
      });
    }
  }

  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    test(`as the program goes on: it keeps it (motion: ${reducedMotion})`, async ({ open }) => {
      const { hand, page } = await open({ body });
      await page.emulateMedia({ reducedMotion });
      await page.getByRole("button", { name: "Pay" }).focus();
      await hand((hand) => void hand.connect(() => document.getElementById("amount")!.focus()));
      await yes(page, hand);
      await expect(page.locator(".ethect-popup")).toHaveCount(0);
      expect(await focused(page)).toBe("Amount");
    });
  }

  test("and gives it to the button of the wallet as the list fades: it is there", async ({
    open,
  }) => {
    const { hand, page } = await open({ body });
    await page.getByRole("button", { name: "Pay" }).focus();
    await hand((hand) =>
      hand.connect(() => {
        const { shadowRoot } = document.querySelector("ethect-wallet")!;
        const button = shadowRoot!.querySelector<HTMLElement>("[data-final-focus]")!;
        document.getElementById("amount")!.focus();
        setTimeout(() => button.focus(), 60);
      }),
    );
    await yes(page, hand);
    await expect(page.locator(".ethect-popup")).toHaveCount(0);
    expect(await focused(page)).toMatch(/^0xf39F/);
  });

  test("in an app made with effect/ui, whose form comes with the account: it keeps it", async ({
    open,
  }) => {
    const { hand, page } = await open({ app: "form", body: '<div id="app"></div>' });
    await page.getByRole("button", { name: "Connect wallet" }).click();
    await yes(page, hand);
    await expect(page.locator(".ethect-popup")).toHaveCount(0);
    expect(await focused(page)).toBe("Amount");
  });
});

/** Dialogs of a page, each with the button that pays in it. */
const dialogs = {
  "a <dialog>": {
    body: `<ethect-wallet></ethect-wallet>
      <dialog id="mine"><h2>Basket</h2><button>Pay</button></dialog>
      <script>mine.showModal()</script>`,
    isOpen: () => (document.getElementById("mine") as HTMLDialogElement).open,
  },
  // As Radix makes them: the rest is hidden, nothing outside can be pressed, the focus is brought
  // back, and Escape is heard before anything in the page hears it.
  "a dialog that hides the rest": {
    body: `<div id="rest" aria-hidden="true"><ethect-wallet></ethect-wallet></div>
      <div id="mine" role="dialog" tabindex="-1" style="position:fixed;inset:20%;background:#fff;pointer-events:auto;z-index:50">
        <h2>Basket</h2><button>Pay</button>
      </div>
      <script>
        document.body.style.pointerEvents = "none";
        document.addEventListener("focusin", ({ target }) => {
          if (!mine.contains(target)) mine.focus();
        });
        document.addEventListener("keydown", (event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          mine.hidden = true;
        }, { capture: true });
        mine.querySelector("button").focus();
      </script>`,
    isOpen: () => !document.getElementById("mine")!.hidden,
  },
};

describe("a program that asks from", () => {
  for (const [name, { body, isOpen }] of Object.entries(dialogs)) {
    test(`${name}: the list is over it, and leaves it open`, async ({ open }) => {
      const { hand, page } = await open({ body });
      await page.getByRole("button", { name: "Pay" }).focus();
      await hand((hand) => void hand.connect());
      const list = page.getByRole("dialog", { name: "Connect wallet" });
      await expect(list).toBeVisible();
      await expect.poll(() => focused(page)).toBe("Connect wallet");
      await page.keyboard.press("Tab");
      expect(await focused(page)).not.toBe("Pay");
      await page.keyboard.press("Escape");
      await expect(list).toBeHidden();
      expect(await page.evaluate(isOpen)).toBe(true);
      expect(await hand(({ said }) => said)).toEqual(["connect: SignerRejected"]);
      await expect.poll(() => focused(page)).toBe("Pay");

      await hand((hand) => void hand.connect());
      await list.getByRole("button", { name: "MetaMask" }).click();
      await expect.poll(() => hand(({ metamask }) => metamask.asked)).toHaveLength(1);
      await hand(({ metamask }) => metamask.yes());
      await expect.poll(() => hand(({ said }) => said.at(-1))).toMatch(/^connect: 0xf39f/);
      await expect(list).toBeHidden();
      expect(await page.evaluate(isOpen)).toBe(true);
      await expect.poll(() => focused(page)).toBe("Pay");
    });
  }

  test("a dialog that has the tag in it: the list is that of the tag", async ({ open }) => {
    const { hand, page } = await open({
      body: `<header><ethect-wallet></ethect-wallet></header>
        <dialog id="mine"><ethect-wallet></ethect-wallet><button>Pay</button></dialog>
        <script>mine.showModal()</script>`,
    });
    await hand((hand) => void hand.connect());
    await expect(page.locator("#mine ethect-wallet").getByRole("dialog")).toBeVisible();
  });

  test("a dialog that closes as it asks: the list stays", async ({ open }) => {
    const { hand, page } = await open({
      body: `<ethect-wallet></ethect-wallet>
        <dialog id="mine"><button onclick="hand.connect(); setTimeout(() => mine.remove(), 100)">Pay</button></dialog>
        <script>mine.showModal()</script>`,
    });
    await page.getByRole("button", { name: "Pay" }).click();
    await expect(page.locator("#mine")).toHaveCount(0);
    const list = page.getByRole("dialog", { name: "Connect wallet" });
    await expect(list).toBeVisible();
    await list.getByRole("button", { name: "MetaMask" }).click();
    await expect.poll(() => hand(({ metamask }) => metamask.asked)).toHaveLength(1);
    await hand(({ metamask }) => metamask.yes());
    await expect.poll(() => hand(({ said }) => said.at(-1))).toMatch(/^connect: 0xf39f/);
    await expect.poll(() => isFree(page)).toBe(true);
  });
});

describe("a window that the browser refused", () => {
  test("has its button within a second, and a press opens it", async ({ open }) => {
    const { opened, page } = await open();
    await page.evaluate(() => {
      const real = window.open.bind(window);
      window.open = () => {
        window.open = real;
        return null;
      };
    });
    await page.getByRole("button", { name: "Connect wallet" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Coinbase Wallet" }).click();
    const button = page.getByRole("dialog").getByRole("button", { name: "Open Coinbase Wallet" });
    await expect(button).toBeVisible({ timeout: 1000 });
    expect(opened).toEqual([]);
    const [popup] = await Promise.all([page.waitForEvent("popup"), button.click()]);
    expect(popup.url()).toContain("https://keys.coinbase.com/connect");
    await expect(button).toBeHidden();
    // the person closes it: that is a no
    await popup.close();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Try again" })).toBeVisible();
  });
});
