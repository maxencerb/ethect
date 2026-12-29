import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";
import { Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { AnvilNode } from "@ethect/core/testing";
import { type App, expect } from "@ethect/examples-devnet/browser";
import { standInsTest } from "@ethect/examples-devnet/stand-ins";
import { verify } from "../src/programs/verify.ts";

/** The top of the page stands still: a slow machine would draw it in place of the tests. */
export const still = { reducedMotion: "reduce" } as const;

/** The page and its server, on two local chains, with a stand-in for each wallet that is no extension. */
export const test = standInsTest(fileURLToPath(new URL("..", import.meta.url)), {
  beside: 31_338,
  browser: still,
});

type Page = App["page"];
/** The page, or the frame that a Safe has it in. */
export type Shown = Page | ReturnType<Page["frameLocator"]>;

/** What the page does with a wallet. */
export const SIGN = "Sign a message";
export const MOVE = "Switch network";
export const SEND = "Send a transaction";
export const ASK = "Ask what the wallet can do";
export const SIGNED = "The server checked it: this account signed the text.";

/** One of them, by its title. */
export const action = (page: Shown, title: string) =>
  page.locator(`article:has(h3:text-is("${title}"))`);

/** What the page says of it, before and after. */
export const said = (page: Shown, title: string) => action(page, title).locator(".said");

/** Presses a button of the page. */
export const press = (page: Shown, name: string | RegExp) =>
  page.getByRole("button", { name }).click();

/** Picks a wallet of the list. */
export const pick = (page: Shown, name: string | RegExp) =>
  page.getByRole("dialog").getByRole("button", { name }).click();

/** Connects the extension, and waits until the page says so. */
export const connect = async ({ page, approve }: App) => {
  await press(page, "Connect wallet");
  await pick(page, "Plain Wallet");
  await approve();
  await page.locator("aside .who strong").waitFor();
};

/** Loads the page again, as the server sends it. The answer runs its script. */
export const reloadWithoutScript = async (page: Page) => {
  let release = () => {};
  const isReleased = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/assets/*.js", (route) => isReleased.then(() => route.continue()));
  await page.reload({ waitUntil: "commit" });
  await expect(page.locator("header")).toHaveCSS("position", "sticky"); // its styles are there
  await page.evaluate(async () => {
    document.body.getBoundingClientRect(); // asks for the fonts
    await document.fonts.ready;
  });
  return () => {
    release();
    return page.waitForLoadState(); // by then the browser has taken the page over
  };
};

/**
 * The server of the tests is one for all of them, and each test has its own chain. A smart account is
 * asked on its chain, so here the same program answers from the chain of this test.
 */
export const verifyHere = async ({ page, run }: App) => {
  const { httpUrl } = await run(AnvilNode.AnvilNode);
  const Nodes = Transport.chains([anvil.pipe(Transport.http(httpUrl))]);
  const { handler } = HttpRouter.toWebHandler(
    HttpRouter.add(
      "POST",
      "/verify",
      verify.pipe(Effect.provide(Nodes), Effect.provide(FetchHttpClient.layer)),
    ),
    { disableLogger: true },
  );
  await page.route("**/verify", async (route) => {
    const request = route.request();
    const body = request.postData();
    const headers = await request.allHeaders();
    const answer = await handler(new Request(request.url(), { method: "POST", headers, body }));
    await route.fulfill({
      status: answer.status,
      contentType: "application/json",
      body: await answer.text(),
    });
  });
};
