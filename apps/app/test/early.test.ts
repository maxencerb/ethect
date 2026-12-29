/** What somebody does before the script of the page has run. `index.html` keeps the last press. */
import { describe } from "vite-plus/test";
import { expect } from "@ethect/examples-devnet/browser";
import { connect, press, reloadWithoutScript, said, SIGN, SIGNED, test } from "./app.ts";

describe.concurrent("before the script has run", () => {
  test("two presses on the button open one list", async ({ app: { page } }) => {
    const list = page.getByRole("dialog");
    await page.addInitScript(() => {
      // Each turn of the page is over at once, as on a slow phone: its parts are ready one by one.
      let now = 0;
      performance.now = () => (now += 10);
    });
    const runScript = await reloadWithoutScript(page);
    await press(page, "Connect wallet");
    await press(page, "Connect wallet");
    await runScript();
    await expect(list).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(list).toHaveCount(0);
    await press(page, "Connect wallet"); // this one is the page's own
    await expect(list).toHaveCount(1);
  });

  test("two presses on an action ask the wallet of the last visit once", async ({ app }) => {
    const { page } = app;
    await connect(app);
    const runScript = await reloadWithoutScript(page);
    await press(page, "Sign it");
    await press(page, "Sign it");
    await runScript();
    await app.approve();
    await expect(said(page, SIGN)).toHaveText(SIGNED);
    const requests = await app.run(app.wallets.plain.requests);
    expect(requests.filter(({ method }) => method === "personal_sign")).toHaveLength(1);
  });

  test("a link works by itself: nothing is pressed after it", async ({ app: { page } }) => {
    const context = page.context();
    await context.route("https://ethect.dev/**", (route) => route.fulfill({ body: "The docs" }));
    const runScript = await reloadWithoutScript(page);
    const docs = page.locator("header").getByRole("link", { name: "Docs" });
    await docs.click({ modifiers: ["ControlOrMeta"] }); // in a tab of its own
    await expect.poll(() => context.pages().length).toBe(2);
    const url = page.url();
    await runScript();
    await press(page, "Connect wallet"); // nothing is open in front of it
    await expect(page.getByRole("dialog")).toHaveCount(1);
    expect(page.url()).toBe(url);
    expect(context.pages()).toHaveLength(2);
  });
});
