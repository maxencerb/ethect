/**
 * The page of a server, with the button in it before the browser runs anything. Who had an account the
 * last time sees it at once: the server reads it in a cookie, and the wallet has not said yet that it is
 * still so.
 */
import { Effect, Layer, Logger } from "effect";
import { FetchHttpClient } from "effect/http";
import { HtmlServer } from "effect/ui/html";
import { describe } from "vite-plus/test";
import { Address, Connection, Transport, Wallets } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { WalletUi } from "@ethect/ui";
import { connect, expect, type Html, test, type Visit } from "./browser.ts";
import { Shop } from "./pages/shop.ts";

/** The log of the server. */
const said: Array<unknown> = [];

/** What a server has: the networks of the app, and no wallet. */
const Server = WalletUi.layer().pipe(
  Layer.provideMerge(Connection.page({ wallets: Wallets.of([]) })),
  Layer.provideMerge(
    Transport.chains([mainnet.pipe(Transport.http()), base.pipe(Transport.http())]),
  ),
  Layer.provide(FetchHttpClient.layer),
  Layer.merge(Logger.layer([Logger.make(({ message }) => void said.push(message))])),
);

declare const window: Window & {
  /** What the button said, each time that it was something else, as a person saw it. */
  seen: Array<string>;
  /** What the server sent. */
  sent: ReadonlyArray<Element>;
};

/** In the page before all the rest: looks at each frame as it is painted. */
const watch = () => {
  window.seen = [];
  const look = () => {
    const button = document.querySelector<HTMLElement>(
      "[data-state=account], [data-state=connect]",
    );
    const words = button?.innerText.replace(/\s+/g, " ");
    if (words !== undefined && words !== window.seen.at(-1)) window.seen.push(words);
    requestAnimationFrame(look);
  };
  look();
};

/** Answers a visitor who has these cookies. */
const serve = (cookies: string): Promise<Html> =>
  HtmlServer.renderToHtml(Shop, { initial: Connection.fromCookie(cookies) }).pipe(
    Effect.map(({ html, state }) => ({
      app: "hydrate" as const,
      head: `<script>(${String(watch)})()</script>`,
      body: `<div id="app">${html}</div>
        <script>window.sent = [...document.querySelectorAll("#app *")]</script>
        <script id="state" type="application/json">${HtmlServer.serializeState(state)}</script>`,
    })),
    Effect.provide(Server),
    Effect.runPromise,
  );

/** In the page: what the server sent and is not there any more, and what it did not send. */
const changed = () => {
  const now = [...document.querySelectorAll("#app *")];
  const without = (some: ReadonlyArray<Element>, others: ReadonlyArray<Element>) =>
    some.filter((one) => !others.includes(one)).map(({ outerHTML }) => outerHTML);
  return { gone: without(window.sent, now), come: without(now, window.sent) };
};

const checking = "0xf39F…2266 Checking your wallet";

/** The button said nothing but these, and says the last one. */
const hasSaid = async ({ page }: Visit, ...said: ReadonlyArray<string>) => {
  await expect.poll(() => page.evaluate(() => window.seen.at(-1))).toBe(said.at(-1));
  // a slow machine may paint its first frame late, and miss one
  expect(said).toEqual(expect.arrayContaining(await page.evaluate(() => window.seen)));
};

for (const mode of ["development", "production"] as const) {
  describe(`a page of a server, in ${mode}`, () => {
    test("is not drawn again: the browser takes it as it is", async ({ open }) => {
      const visit = await open(serve, { mode });
      const { hand, logged, page } = visit;
      await hand(({ ready }) => ready);
      await page.waitForTimeout(300);
      expect(await page.evaluate(changed)).toEqual({ gone: [], come: [] });
      await hasSaid(visit, "Connect wallet");
      await connect(visit);
      await expect(page.getByText("Hello 0xf39f")).toBeVisible();
      expect([...said, ...logged]).toEqual([]);
    });

    test("has the account of the last visit, marked until its wallet is back", async ({ open }) => {
      const visit = await open(serve, { mode });
      const { hand, logged, page } = visit;
      await hand(({ ready }) => ready);
      await connect(visit);
      await page.reload();
      await expect(page.getByText("Hello 0xf39f")).toBeVisible();
      await hasSaid(visit, checking, "0xf39F…2266");
      // for a screen reader: nothing moves on the screen
      const mark = '<span class="ethect-sr">Checking your wallet</span>';
      expect(await page.evaluate(changed)).toEqual({ gone: [mark], come: [] });
      expect([...said, ...logged]).toEqual([]);
    });
  });
}

describe("an account that a server sent, and is not there any more", () => {
  test("is never shown as connected: the person took the site away", async ({ open }) => {
    const visit = await open(serve);
    const { hand, page } = visit;
    await hand(({ ready }) => ready);
    await connect(visit);
    // in the wallet, with the page closed
    await page.evaluate(() => localStorage.removeItem("extension io.metamask"));
    await page.reload();
    await expect(page.getByText("Bye")).toBeVisible();
    await hasSaid(visit, checking, "Connect wallet");
  });

  test("is never shown as connected: the wallet has another one", async ({ open }) => {
    const visit = await open(serve);
    const { hand, page } = visit;
    await hand(({ ready }) => ready);
    await connect(visit);
    await page.evaluate(() =>
      localStorage.setItem("extension io.metamask", "0x70997970c51812dc3a010c7d01b50e0d17dc79c8"),
    );
    await page.reload();
    await expect(page.getByText("Hello 0x7099")).toBeVisible();
    await hasSaid(visit, checking, "0x7099…79C8");
  });

  test("is never shown as connected: the page was kept by a cache", async ({ open }) => {
    const [cookie] = Connection.toCookie({
      _tag: "Connected",
      wallet: "io.metamask",
      accounts: [Address.makeUnsafe("0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266")],
      chainId: 1,
    }).split(";");
    const visit = await open(() => serve(cookie!));
    await hasSaid(visit, checking, "Connect wallet");
  });
});
