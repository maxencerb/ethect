import { existsSync } from "node:fs";
import { NodeServices } from "@effect/platform-node";
import { assert, layer } from "@effect/vitest";
import { Context, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { type Browser, chromium } from "playwright";
import { start } from "../dev/start.ts";
import type { Settings } from "../src/settings.ts";

/** The app that `vp run dev` starts. */
class App extends Context.Service<App, { readonly page: string; readonly settings: Settings }>()(
  "test/App",
) {}
const Dev = Layer.effect(App, start).pipe(
  Layer.provide(Layer.merge(NodeServices.layer, FetchHttpClient.layer)),
);

const browser = Effect.acquireRelease(
  Effect.promise(() => chromium.launch()),
  (browser: Browser) => Effect.promise(() => browser.close()),
);

// Playwright's browser is not installed with the packages: `vpx playwright install chromium`.
const installed = existsSync(chromium.executablePath());

layer(Dev, { excludeTestServices: true, timeout: "60 seconds" })("the page", (it) => {
  it.effect("is whole before any script runs", () =>
    Effect.gen(function* () {
      const { page } = yield* App;
      const html = yield* Effect.promise(async () =>
        (await fetch(`${page}?of=alice.eth,nobody.eth`)).text(),
      );
      for (const text of ["alice.eth", "USDC", "2501", "OP Mainnet", "This name has no address."]) {
        assert.include(html, text);
      }
    }),
  );

  it.effect("lets nothing typed or read close its script", () =>
    Effect.gen(function* () {
      const { page } = yield* App;
      const typed = encodeURIComponent("</script><script>alert(1)</script>");
      const html = yield* Effect.promise(async () => (await fetch(`${page}?of=${typed}`)).text());
      assert.notInclude(html, "<script>alert(1)");
    }),
  );

  it.effect.skipIf(!installed)("goes on in the browser from what the server sent", () =>
    Effect.gen(function* () {
      const app = yield* App;
      const chrome = yield* browser;
      yield* Effect.promise(async () => {
        const page = await chrome.newPage();
        page.setDefaultTimeout(15_000);
        const problems: Array<string> = [];
        page.on("pageerror", (error) => problems.push(error.message));
        page.on("console", (message) => {
          if (message.type() === "error") problems.push(message.text());
        });
        await page.clock.install();
        await page.goto(app.page);
        await page.getByText("Type one or several addresses").waitFor();

        await page.getByLabel("Addresses or names").fill("alice.eth, bob.eth");
        await page.getByRole("button", { name: "Show" }).click();
        const alice = page.getByRole("region", { name: "alice.eth" });
        await alice.getByRole("row", { name: "USDC Ethereum 2501 $2,501.00" }).waitFor();
        // Fifteen seconds later the browser asks each node by itself, then the prices.
        const nodes = new Set<string>();
        page.on("request", (request) => {
          if (request.method() === "POST") nodes.add(request.url().replace(/\/$/, ""));
        });
        let prices = 0;
        page.on("response", (response) => {
          if (response.url().includes("/api/prices")) prices++;
        });
        // The first fifteen seconds start once the scripts have run: again until they did.
        while (prices === 0) {
          await page.clock.fastForward(16_000);
          await page.waitForTimeout(100);
        }
        assert.deepStrictEqual([...nodes].sort(), app.settings.chains.map(({ url }) => url).sort());
        await alice.getByRole("row", { name: "USDC Ethereum 2501 $2,501.00" }).waitFor();
        assert.deepStrictEqual(problems, []);
      });
    }),
  );
});
