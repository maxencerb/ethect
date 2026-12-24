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

  test("goes on in the browser from what the server sent", async ({ page }) => {
    const problems: Array<string> = [];
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    await page.clock.install();
    await page.goto("/");
    await expect(page.getByText("Type one or several addresses")).toBeVisible();

    await page.getByLabel("Addresses or names").fill("alice.eth, bob.eth");
    await page.getByRole("button", { name: "Show" }).click();
    const alice = page.getByRole("region", { name: "alice.eth" });
    const usdc = alice.getByRole("row", { name: "USDC Ethereum 2,501 $2,501.00" });
    await expect(usdc).toBeVisible();

    // Fifteen seconds later the browser asks each node by itself, then the prices.
    const nodes = new Set<string>();
    page.on("request", (request) => {
      if (request.method() === "POST") nodes.add(new URL(request.url()).origin);
    });
    let prices = 0;
    page.on("response", (response) => {
      if (response.url().includes("/api/prices")) prices += 1;
    });
    // They start once the scripts have run: again until they did.
    await expect
      .poll(async () => {
        await page.clock.fastForward(16_000);
        return prices;
      })
      .toBeGreaterThan(0);
    expect(nodes.size).toBe(3);
    await expect(usdc).toBeVisible();
    expect(problems).toEqual([]);
  });
});
