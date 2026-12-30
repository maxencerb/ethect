import { fileURLToPath } from "node:url";
import { describe } from "vite-plus/test";
import { expect, pageTest } from "@ethect/examples-devnet/browser";

/** The app that `vp run dev` starts, on its local chains. */
const test = pageTest(fileURLToPath(new URL("..", import.meta.url)));

describe("the page", () => {
  test("is whole before any script runs", async ({ server }) => {
    const html = await (await fetch(`${server}?of=alice.eth,nobody.eth`)).text();
    for (const text of ["alice.eth", "USDC", "2,501", "OP Mainnet", "This name has no address."]) {
      expect(html).toContain(text);
    }
  });

  test("lets nothing typed or read close its script", async ({ server }) => {
    const typed = encodeURIComponent("</script><script>alert(1)</script>");
    const html = await (await fetch(`${server}?of=${typed}`)).text();
    expect(html).toContain("This is neither an address nor a name.");
    expect(html).not.toContain("<script>alert(1)");
  });

  test("has nothing at another path", async ({ server }) => {
    expect((await fetch(`${server}no/such/page`)).status).toBe(404);
  });

  test("shows once an account typed as a name and as its address", async ({ page }) => {
    await page.goto("/?of=bob.eth,0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
    await expect(page.getByRole("region")).toHaveCount(1);
  });

  test("tells no visitor where its nodes are", async ({ server }) => {
    for (const path of ["?of=alice.eth", "api/portfolio?of=alice.eth"]) {
      const text = await (await fetch(server + path)).text();
      expect(text).toContain("alice.eth");
      expect(text.replaceAll(server, "")).not.toContain("127.0.0.1");
    }
  });

  test("goes on in the browser from what the server sent", async ({ page }) => {
    const problems: Array<string> = [];
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    let reads = 0;
    page.on("response", (response) => {
      if (response.url().includes("/api/portfolio")) reads += 1;
    });
    await page.clock.install();
    await page.goto("/");
    await expect(page.getByText("Type one or several addresses")).toBeVisible();

    await page.getByLabel("Addresses or names").fill("alice.eth, bob.eth");
    await page.getByRole("button", { name: "Show" }).click();
    const alice = page.getByRole("region", { name: "alice.eth" });
    const usdc = alice.getByRole("row", { name: "USDC Ethereum 2,501 $2,501.00" });
    await expect(usdc).toBeVisible();

    // The page has just been read: nothing is asked in its first fifteen seconds.
    await page.waitForLoadState("networkidle");
    await page.clock.runFor(10_000);
    expect(reads).toBe(0);
    await page.clock.runFor(6_000);
    await expect.poll(() => reads).toBe(1);
    await expect(usdc).toBeVisible();
    expect(problems).toEqual([]);

    await page.route("**/api/portfolio?**", (route) => route.abort());
    await page.clock.runFor(16_000);
    await expect(page.getByText("These amounts may be old")).toBeVisible();
    await expect(usdc).toBeVisible();
  });
});

describe.runIf(process.env["NIGHT"])("the page, at night", () => {
  test("reads by itself when what the server sent cannot be read", async ({ page }) => {
    await page.route("**/?of=alice.eth", async (route) => {
      const response = await route.fetch();
      const html = await response.text();
      await route.fulfill({ response, body: html.replace('{"typed"', '{"tipped"') });
    });
    const read = page.waitForResponse("**/api/portfolio?**");
    await page.goto("/?of=alice.eth");
    expect((await read).ok()).toBe(true);
    await expect(page.getByRole("row", { name: "USDC Ethereum 2,501 $2,501.00" })).toBeVisible();
  });

  test("says that it is old when the server takes a request and never answers", async ({
    page,
  }) => {
    await page.clock.install();
    await page.goto("/?of=alice.eth");
    await page.waitForLoadState("networkidle");
    await page.route("**/api/portfolio?**", () => {}); // until the page goes
    await page.clock.runFor(16_000);
    await page.clock.runFor(20_000);
    await expect(page.getByText("These amounts may be old")).toBeVisible({ timeout: 5_000 });
  });

  test("keeps the columns apart on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 700 });
    await page.goto("/?of=alice.eth");
    const row = page.getByRole("row", { name: /^ETH Ethereum/ });
    const texts = await row.locator("td").evaluateAll((cells) =>
      cells.map((cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        const { left, right } = range.getBoundingClientRect();
        return { left, right };
      }),
    );
    for (const [i, { left }] of texts.entries()) {
      if (i > 0) expect(left - texts[i - 1]!.right).toBeGreaterThan(6);
    }
    expect(texts.at(-1)!.right).toBeLessThanOrEqual(360);
  });
});
