/**
 * Opens the built site as a reader does, and fails on what the browser refuses or cannot run. A script
 * that the policy of `_headers` stops says it in the console and nowhere else.
 *
 *   bun run build && bun run check:pages
 *   ENGINE=webkit bun run check:pages        the engine of Safari, or `firefox`
 *
 * It opens one page of each kind: those that load the same scripts are of one kind. On each it changes the
 * theme, searches, and uses the tabs, the copy buttons, the players and the live button that are there.
 */
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, firefox, type Page, webkit } from "playwright";
import { SCRIPTS } from "../policy.mjs";
import { SITE_URL } from "../site.mjs";
import { dist, serve } from "./built.ts";

const engines = { chromium, firefox, webkit };
const engine = engines[(process.env["ENGINE"] ?? "chromium") as keyof typeof engines];

/** The first page of each kind, by the scripts in its HTML. */
const kinds = new Map(
  globSync("**/*.html", { cwd: dist })
    .sort()
    .reverse()
    .map((page) => {
      const scripts = readFileSync(join(dist, page), "utf8").match(SCRIPTS);
      return [[...new Set(scripts)].sort().join("\n"), page] as const;
    }),
);

/** What a reader does on a page, with what is there. */
const use = async (page: Page): Promise<void> => {
  const light = page.locator('[data-theme-value="light"]:visible');
  // the switch is in the menu of a page that has one, and the menu is open on a computer
  await light.first().click();
  await page.waitForFunction(() => document.documentElement.dataset["theme"] === "light");

  for (const tabs of await page.locator('[role="tablist"]:visible').all()) {
    const last = tabs.getByRole("tab").last();
    await last.click();
    if ((await last.getAttribute("aria-selected")) !== "true")
      throw new Error("a tab stays closed");
  }

  const copyPage = page.locator("[data-copy-page]");
  if ((await copyPage.count()) > 0) {
    await copyPage.click();
    await page.locator("[data-copy-page][data-copied]").waitFor();
  }
  const copyCode = page.locator(".expressive-code .copy button:visible").first();
  if ((await copyCode.count()) > 0) {
    await copyCode.click();
    await page.locator(".expressive-code .copy .feedback.show").first().waitFor();
  }

  const player = page.locator(".playback").first();
  if ((await player.count()) > 0) {
    const step = player.locator('.steps:not([aria-hidden="true"]) button').first();
    await step.click();
    await player.locator('.steps button:first-child[aria-pressed="true"]').first().waitFor();
  }

  const demo = page.locator("[data-wallet-demo]").first();
  if ((await demo.count()) > 0) {
    await demo.getByRole("button", { name: "Try it" }).click();
    const list = page.getByRole("dialog");
    await list.waitFor();
    await page.keyboard.press("Escape");
    await list.waitFor({ state: "hidden" });
  }

  await page.locator("button[data-open-modal]").first().click();
  await page.locator(".pagefind-ui__search-input").fill("getBalance");
  await page.locator(".pagefind-ui__result-link").first().waitFor();
};

const browser = await engine.launch();

const faultsOf = async (file: string): Promise<ReadonlyArray<string>> => {
  const faults: Array<string> = [];
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
    ...(engine === chromium ? { permissions: ["clipboard-read", "clipboard-write"] } : {}),
  });
  await serve(context);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on("console", (message) => {
    if (message.type() === "error") faults.push(message.text());
  });
  page.on("pageerror", (error) => faults.push(String(error)));
  await page.goto(`${SITE_URL}/${file.replace(/index\.html$/, "")}`);
  await use(page).catch((error: unknown) => faults.push(String(error)));
  await context.close();
  return faults.map((fault) => `/${file}: ${fault}`);
};

// one after the other: in the engine of Safari, a page that copies ends what another one was copying
const faults: Array<string> = [];
for (const page of kinds.values()) faults.push(...(await faultsOf(page)));
await browser.close();
for (const fault of faults) console.error(fault);
console.log(`${kinds.size} kinds of pages, ${faults.length} faults`);
if (faults.length > 0) process.exitCode = 1;
