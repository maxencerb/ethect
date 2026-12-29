/** The code of a wallet: a camera reads it, a link opens it, and "Copy link" has it. */
import { createRequire } from "node:module";
import type jsqr from "jsqr";
import { describe } from "vite-plus/test";
import { expect, iPhone, test, type Visit } from "./browser.ts";

declare const window: Window & {
  /** The frames, one after the other, that said that there is a code and did not have it. */
  without: number;
  copied: string;
  jsQR: typeof jsqr.default;
};

/** In the page before all the rest: looks at each frame as it is painted, and takes what is copied. */
const watch = () => {
  window.without = 0;
  let count = 0;
  const look = () => {
    const list = document
      .querySelector("ethect-wallet")
      ?.shadowRoot?.querySelector(".ethect-popup");
    const isSaid = [...(list?.querySelectorAll("button:enabled") ?? [])].some(({ textContent }) =>
      textContent.includes("Copy link"),
    );
    const isDrawn = list?.querySelector(".ethect-matrix, a[href*='uri=wc']") != null;
    count = isSaid && !isDrawn ? count + 1 : 0;
    window.without = Math.max(window.without, count);
    requestAnimationFrame(look);
  };
  look();
  navigator.clipboard.writeText = async (text) => {
    window.copied = text;
  };
};
const html = { head: `<script>(${String(watch)})()</script>` };

/** What a camera reads in front of the screen, from near and from far: jsQR misses some at one size. */
const read = async (page: Visit["page"]): Promise<string> => {
  const picture = (await page.locator(".ethect-code").screenshot()).toString("base64");
  return page.evaluate(async (picture) => {
    const image = await createImageBitmap(
      await (await fetch(`data:image/png;base64,${picture}`)).blob(),
    );
    for (const size of [600, 450, 900]) {
      const drawn = new OffscreenCanvas(size, size).getContext("2d")!;
      drawn.drawImage(image, 0, 0, size, size);
      const found = window.jsQR(drawn.getImageData(0, 0, size, size).data, size, size);
      if (found !== null) return found.data;
    }
    return "";
  }, picture);
};

describe("a code", () => {
  test("is read by the camera of a phone, which connects", async ({ open }) => {
    const { hand, page } = await open(html);
    await page.addScriptTag({ path: createRequire(import.meta.url).resolve("jsqr") });
    await page.getByRole("button", { name: "Connect wallet" }).click();
    const list = page.getByRole("dialog");
    await list.getByRole("button", { name: "WalletConnect" }).click();
    await list.getByRole("button", { name: "Copy link" }).click();
    await expect(list.getByRole("button", { name: "Link copied" })).toBeVisible();
    const uri = await page.evaluate(() => window.copied);
    expect(uri).toMatch(/^wc:[0-9a-f]{64}@2\?/);
    await expect.poll(() => read(page)).toBe(uri);
    await hand(({ phone }, uri) => phone.scan(uri), uri);
    await expect.poll(() => hand(({ phone }) => phone.asked)).toEqual(["connect to Orchard"]);
    await hand(({ phone }) => phone.yes());
    await expect(page.getByRole("button", { name: "0x19E7" })).toBeVisible();
    await expect(list).toBeHidden();
  });

  for (const [what, wallet, drawn, options] of [
    ["picture", "WalletConnect", ".ethect-matrix", undefined],
    ["link", "Rainbow", "a[href*='uri=wc']", iPhone],
  ] as const) {
    test(`has its ${what} as soon as the list says that there is one`, async ({ open }) => {
      const { page } = await open(html, options);
      await page.getByRole("button", { name: "Connect wallet" }).click();
      const list = page.getByRole("dialog");
      // the way back gives nothing up: the second time, the screen opens on a code that is there
      for (const _ of ["the first time", "the second"]) {
        await list.getByRole("button", { name: wallet }).click();
        await expect(list.getByRole("button", { name: "Copy link" })).toBeEnabled();
        await expect(list.locator(drawn)).toBeVisible();
        // the app of the phone came before the page
        await page.bringToFront();
        await page.waitForTimeout(300);
        await list.getByRole("button", { name: "Back" }).click();
      }
      expect(await page.evaluate(() => window.without)).toBeLessThanOrEqual(1);
    });
  }
});
