/** A button that somebody drew by themselves over the parts, as the guide does. */
import type { Page } from "playwright";
import { describe } from "vite-plus/test";
import { expect, iPhone, isFree, test, type Visit } from "./browser.ts";

const app = { app: "own", body: '<div id="app"></div>' } as const;
const button = (page: Page, name: string) => page.getByRole("button", { name });
const title = (page: Page, name: string) => page.getByRole("heading", { name });

/** Many extensions: they do not all fit on the first screen. */
const more = () => {
  const provider = { request: () => new Promise(() => {}) };
  for (const name of ["Ambire", "Frame", "Ledger", "Phantom", "Taho"]) {
    const info = { uuid: name, name, rdns: `app.${name}`, icon: "data:image/svg+xml,<svg/>" };
    window.dispatchEvent(
      new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }),
    );
  }
};

/** The person connects MetaMask. */
const connect = async ({ hand, page }: Visit) => {
  await button(page, "Connect wallet").click();
  await button(page, "MetaMask").click();
  await expect.poll(() => hand(({ metamask }) => metamask.asked)).toHaveLength(1);
  await hand(({ metamask }) => metamask.yes());
  await expect(page.getByRole("dialog")).toBeHidden();
};

describe("a wallet button of your own", () => {
  test("connects, says what happened, and gives the focus back", async ({ open }) => {
    const { hand, page } = await open(app);
    await button(page, "Connect wallet").click();
    await expect(page.getByRole("dialog", { name: "Connect wallet" })).toBeVisible();
    await expect(title(page, "Connect wallet")).toBeFocused();
    expect(await isFree(page)).toBe(false);
    await button(page, "MetaMask").click();
    await expect(title(page, "Confirm in MetaMask")).toBeFocused();
    await hand(({ metamask }) => metamask.no());
    await button(page, "Try again").click();
    await expect.poll(() => hand(({ metamask }) => metamask.asked)).toHaveLength(1);
    await hand(({ metamask }) => metamask.yes());
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(button(page, "0xf39F")).toBeFocused();
    await expect(page.getByRole("status").first()).toContainText("MetaMask");
    await expect.poll(() => isFree(page)).toBe(true);
  });

  test("has every wallet, and finds one by its name", async ({ open }) => {
    const { page } = await open(app);
    await page.evaluate(more);
    await button(page, "Connect wallet").click();
    await button(page, "All wallets").click();
    await page.getByRole("searchbox").fill("rab");
    await expect(page.locator(".row")).toHaveText(["RabbyQR code"]);
    await button(page, "Rabby").click();
    await expect(title(page, "Scan with Rabby")).toBeFocused();
    const code = page.locator(".code img").first();
    await expect(code).toBeVisible();
    const { width } = (await code.boundingBox())!;
    expect(width).toBeGreaterThan(250);
    await button(page, "Copy link").click();
    await expect(button(page, "Link copied")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    // the link that was copied may be used in the wallet from now on
    await expect(button(page, "Connecting")).toBeFocused();
  });

  test("goes to another network and comes back, and leaves", async ({ open }) => {
    const visit = await open(app);
    const { hand, page } = visit;
    await connect(visit);
    await button(page, "0xf39F").click();
    const account = page.getByRole("dialog", { name: "Account" });
    await expect(account).toContainText("1 ETH");
    await button(page, "Ethereum").click();
    await expect(title(page, "Switch network")).toBeFocused();
    await expect(button(page, "Ethereum")).toHaveAttribute("aria-pressed", "true");
    await button(page, "Base").click();
    await expect(title(page, "Base")).toBeFocused();
    await expect(page.getByRole("dialog")).toContainText("Confirm the network change in MetaMask.");
    await hand(({ metamask }) => metamask.yes());
    await expect(account.getByRole("button", { name: "Base" })).toBeVisible();
    await button(page, "Disconnect").click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(button(page, "Connect wallet")).toBeFocused();
  });

  test("says what a program waits for, until it is over", async ({ open }) => {
    const visit = await open(app);
    const { hand, page } = visit;
    await hand((hand) => void hand.connect(() => hand.sign()));
    await button(page, "MetaMask").click();
    await expect.poll(() => hand(({ metamask }) => metamask.asked)).toHaveLength(1);
    await hand(({ metamask }) => metamask.yes());
    await expect.poll(() => hand(({ metamask }) => metamask.asked)).toEqual(["personal_sign"]);
    const waiting = page.locator(".waiting");
    await expect(waiting).toContainText("MetaMask");
    await hand(({ metamask }) => metamask.yes());
    await expect(waiting).toBeEmpty();
    await expect.poll(() => hand(({ said }) => said.at(-1))).toBe("sign: 0x5a5a");
  });

  test("opens the app of a phone, and what is touched is large enough", async ({ open }) => {
    const { opened, page } = await open(app, iPhone);
    await button(page, "Connect wallet").tap();
    await expect(title(page, "Connect wallet")).toBeFocused();
    for (const touched of await page.getByRole("dialog").getByRole("button").all()) {
      expect((await touched.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await button(page, "Rainbow").tap();
    await expect.poll(() => opened).toHaveLength(1);
    expect(opened[0]).toMatch(/^https:\/\/rnbwapp\.com\/wc\?uri=wc/);
    await button(page, "Open Rainbow").tap();
    await expect.poll(() => opened).toEqual([opened[0], opened[0]]);
  });

  test("can be closed on a phone that it fills", async ({ open }) => {
    const { page } = await open(app, { ...iPhone, viewport: { width: 740, height: 330 } });
    await button(page, "Connect wallet").tap();
    // there is no Escape there, and no place beside it to press
    await button(page, "Close").tap();
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  test("never shows the picture of one account for another", async ({ open }) => {
    const visit = await open(app);
    const { hand, page } = visit;
    let second = () => {};
    const come = new Promise<void>((resolve) => (second = resolve));
    await page.route("https://pictures.test/**", async (route) => {
      const isFirst = route.request().url().toLowerCase().includes("0xf39f");
      if (!isFirst) await come;
      const fill = isFirst ? "red" : "blue";
      const body = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path fill="${fill}" d="M0 0h1v1H0z"/></svg>`;
      await route.fulfill({ contentType: "image/svg+xml", body });
    });
    await connect(visit);
    await button(page, "0xf39F").click();
    const picture = page.getByRole("dialog").locator("img").first();
    /** What the person sees in the middle of it. */
    const seen = async () => {
      const shot = (await picture.screenshot()).toString("base64");
      return page.evaluate(async (shot) => {
        const image = await createImageBitmap(
          await (await fetch(`data:image/png;base64,${shot}`)).blob(),
        );
        const drawn = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
        drawn.drawImage(image, 0, 0);
        return [...drawn.getImageData(image.width / 2, image.height / 2, 1, 1).data].join();
      }, shot);
    };
    await expect.poll(seen).toBe("255,0,0,255");
    await hand(({ metamask }) => metamask.becomes("0x70997970c51812dc3a010c7d01b50e0d17dc79c8"));
    await expect(page.getByRole("dialog")).toContainText("0x7099");
    await expect.poll(seen).not.toBe("255,0,0,255");
    second();
    await expect.poll(seen).toBe("0,0,255,255");
  });

  test("draws an account whose picture fails by its own address", async ({ open }) => {
    const visit = await open(app);
    const { hand, page } = visit;
    await page.route("https://pictures.test/**", (route) =>
      route.fulfill({ contentType: "image/png", body: "no picture" }),
    );
    await connect(visit);
    await button(page, "0xf39F").click();
    const picture = page.getByRole("dialog").locator("img").first();
    await expect(picture).toHaveAttribute("src", /^data:/);
    const first = await picture.getAttribute("src");
    await hand(({ metamask }) => metamask.becomes("0x70997970c51812dc3a010c7d01b50e0d17dc79c8"));
    await expect(page.getByRole("dialog")).toContainText("0x7099");
    // that of the second account was asked for, and failed too
    await page.waitForTimeout(300);
    await expect(picture).toHaveAttribute("src", /^data:/);
    expect(await picture.getAttribute("src")).not.toBe(first);
  });
});

describe("the drawn list, in a page of your own", () => {
  test("is there while nobody is connected, and not after a reload", async ({ open }) => {
    const visit = await open({ ...app, app: "own-list" });
    const { hand, page } = visit;
    await button(page, "MetaMask").click();
    await expect.poll(() => hand(({ metamask }) => metamask.asked)).toHaveLength(1);
    await hand(({ metamask }) => metamask.yes());
    await expect(page.getByText("You are in.")).toBeVisible();
    await page.reload();
    await expect(page.getByText("You are in.")).toBeVisible();
    await expect(button(page, "MetaMask")).toHaveCount(0);
  });
});

/** `PICTURES=1` takes the pictures of the guide, at `apps/docs/src/components/own-wallet`. Look at them then. */
describe.runIf(process.env["PICTURES"])("the pictures of the guide", () => {
  const folder = new URL("../../../../apps/docs/src/components/own-wallet/", import.meta.url);

  test("are of the page of the guide", async ({ open }) => {
    const viewport = { width: 640, height: 900 };
    const visit = await open(app, { viewport, deviceScaleFactor: 2 });
    const { page } = visit;
    // on whole pixels at its top, and no line of the shade at its end
    await page.addStyleTag({
      content: ".panel { margin-block-start: 0 } .shade { background: #fffdf6 }",
    });
    const take = (name: string) =>
      page.locator(".panel").screenshot({ path: new URL(`${name}.png`, folder).pathname });
    await button(page, "Connect wallet").click();
    await expect(button(page, "MetaMask")).toBeVisible();
    await take("list");
    await button(page, "Rainbow").click();
    await expect(page.locator(".code img").first()).toHaveAttribute("src", /^data:/);
    await take("code");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await connect(visit);
    await button(page, "0xf39F").click();
    await expect(page.getByRole("dialog")).toContainText("1 ETH");
    await take("account");
  });
});

describe("a list of wallets of your own, in React", () => {
  test("connects, and shows how it goes with each wallet", async ({ open }) => {
    const { hand, page } = await open({ ...app, app: "own-react" });
    await button(page, "Rainbow").click();
    await expect(title(page, "Scan with Rainbow")).toBeVisible();
    await expect(page.getByRole("img", { name: "QR code" })).toBeVisible();
    await button(page, "Back").click();
    await button(page, "MetaMask").click();
    await expect(title(page, "Confirm in MetaMask")).toBeVisible();
    await hand(({ metamask }) => metamask.no());
    await expect(page.getByRole("status")).toContainText("MetaMask");
    await button(page, "Try again").click();
    await expect.poll(() => hand(({ metamask }) => metamask.asked)).toHaveLength(1);
    await hand(({ metamask }) => metamask.yes());
    await expect(page.getByText("0xf39F…2266")).toBeVisible();
    await button(page, "Disconnect").click();
    await expect(title(page, "Connect wallet")).toBeVisible();
    await expect(button(page, "MetaMask")).toBeVisible();
  });

  test("opens the app of a phone, in place of a code", async ({ open }) => {
    const { opened, page } = await open({ ...app, app: "own-react" }, iPhone);
    await button(page, "Rainbow").tap();
    await button(page, "Open Rainbow").tap();
    await expect.poll(() => opened).toHaveLength(1);
    expect(opened[0]).toMatch(/^https:\/\/rnbwapp\.com\/wc\?uri=wc/);
  });
});
