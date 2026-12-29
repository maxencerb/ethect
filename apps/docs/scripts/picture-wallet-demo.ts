/**
 * Takes the pictures of `WalletDemo`, of the demo itself: its small page as a whole window, with the
 * list of wallets open. In each look and each theme, on a computer and on a phone.
 *
 *   bun run build && node scripts/picture-wallet-demo.ts
 *
 * Then look at them, and build again: the site has the new ones.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { chromium } from "playwright";
import { SITE_URL } from "../site.mjs";

const app = join(import.meta.dirname, "..");
const pictures = join(app, "src/components/wallet-demo/pictures");
const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
};

/** The page that has the demo in each look, by what the names of the pictures start with. */
const looks = { "": "ui/guides/button", "green-": "ui/guides/look" };
const windows = {
  "": { viewport: { width: 800, height: 540 } },
  "-narrow": { viewport: { width: 390, height: 560 }, hasTouch: true, isMobile: true },
};
const themes = ["light", "dark"] as const;

const browser = await chromium.launch();

const take = async (look: string, colorScheme: (typeof themes)[number], size: string) => {
  const page = await browser.newPage({
    ...windows[size as keyof typeof windows],
    colorScheme,
    deviceScaleFactor: 2,
  });
  await page.route("**/*", (route) => {
    const to = new URL(route.request().url());
    const path = join(app, "dist", to.pathname);
    const file = existsSync(path) && statSync(path).isDirectory() ? join(path, "index.html") : path;
    return to.origin === SITE_URL && existsSync(file)
      ? route.fulfill({ body: readFileSync(file), contentType: types[extname(file)] })
      : route.abort();
  });
  await page.goto(`${SITE_URL}/${looks[look as keyof typeof looks]}/`);
  // its small page, and nothing else, as large as the window
  await page.locator(".wallet-demo .stage").evaluate((stage) => {
    stage.setAttribute("style", "position: fixed; inset: 0; border: 0; border-radius: 0");
    document.body.replaceChildren(stage);
  });
  await page.getByRole("button", { name: "Try it" }).click();
  await page.getByRole("dialog").waitFor();
  // it has moved in
  await page.waitForTimeout(1000);
  await page.screenshot({ path: join(pictures, `${look}${colorScheme}${size}.png`) });
};

await Promise.all(
  Object.keys(looks).flatMap((look) =>
    themes.flatMap((theme) => Object.keys(windows).map((size) => take(look, theme, size))),
  ),
);
await browser.close();
