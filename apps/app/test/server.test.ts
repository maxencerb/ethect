/** What the server sends, before a script runs and once the browser takes it over. */
import { afterAll, describe, vi } from "vite-plus/test";
import { type App, expect, newContext } from "@ethect/examples-devnet/browser";
import { fr } from "@ethect/ui/locales";
import { TEXT } from "../src/programs/sign.ts";
import { connect, reloadWithoutScript, test } from "./app.ts";

/**
 * Where things are on the page, and how wide and high they are. The server does not know what the
 * button calls a local chain: `worker.test.ts` has the whole header, on Base.
 */
const places = (page: App["page"]) =>
  page.evaluate(() => {
    scrollTo({ top: 0, behavior: "instant" }); // a reload keeps where it was
    const things = "header button:last-of-type, h1, h2, h3, aside, article, fieldset, pre";
    return [...document.querySelectorAll(things)].map((thing) => {
      const { x, y, width, height } = thing.getBoundingClientRect();
      return { thing: thing.tagName, x, y, width, height };
    });
  });

// There effect/ui says which component it cannot hand over to the browser: one with a secret in it.
const log = vi.spyOn(console, "log");
afterAll(() => expect(log.mock.calls).toEqual([]));

describe.concurrent("the page as the server sends it", () => {
  test("has the account and the look of the last visit, and nothing moves then", async ({
    app,
  }) => {
    const { page } = app;
    const header = page.locator("header");
    const account = header.getByRole("button", { name: "0x7099…79C8" });
    const isChecking = header.getByText(fr["button.checking"]);
    await expect(page.locator("aside")).toContainText("Connect, then reload:");
    await connect(app);
    await expect(page.locator("aside")).toContainText("Reload the page:");
    await page.getByRole("radio", { name: "Dark" }).check();
    await page.getByLabel("Language").selectOption("Français");
    await expect(header.getByText(fr["network.title"])).toBeAttached();
    const before = await app.run(app.wallets.plain.requests);

    const runScript = await reloadWithoutScript(page);
    await expect(account).toBeVisible();
    await expect(isChecking).toBeAttached();
    await expect(page.locator("aside .who")).toContainText("First chain");
    await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
    const drawn = await places(page);

    await runScript();
    await expect(isChecking).not.toBeAttached();
    await expect(account).toBeVisible();
    expect(await places(page)).toEqual(drawn);
    const asked = (await app.run(app.wallets.plain.requests)).slice(before.length);
    expect(asked.map(({ method }) => method)).not.toContain("eth_requestAccounts");
  });

  test("can be read with no JavaScript", async ({ browser, server }) => {
    const context = await newContext(browser, { baseURL: server, javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.locator("noscript p")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Every wallet, one button.");
    await expect(page.locator("blockquote")).toHaveText(TEXT);
    await expect(page.locator("article pre").first()).toContainText("Signer.signMessage(TEXT");
    await context.close();
  });

  test("takes nothing from a cookie that is not a look", async ({ server }) => {
    const teal = { accent: "#0f766e", corners: "sharp", scheme: "dark", show: ["name"] };
    const looks = [
      { ...teal, language: "en", hasNetwork: true }, // of before the network was one of three
      { ...teal, language: "en", networkButton: "icon", accent: "#0f766e; } body { display: none" },
      "</style><script>alert(1)</script>",
    ];
    for (const look of looks) {
      const cookie = `look=${encodeURIComponent(JSON.stringify(look))}`;
      const response = await fetch(server, { headers: { cookie } });
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain(">:root {\n  color-scheme: light dark;\n}</style>");
      expect(html).not.toContain("alert(1)");
    }
  });
});
