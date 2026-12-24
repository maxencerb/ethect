import { Context, Effect, Layer, ManagedRuntime, Scope } from "effect";
import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  chromium,
  type Page,
  type Route,
} from "playwright";
import { expect as baseExpect } from "playwright/test";
import { createServer } from "vite-plus";
import { test as base } from "vite-plus/test";
import { Anvil, Eth } from "@ethect/core/rpc";
import { AnvilNode } from "@ethect/core/testing";
import * as Devnet from "./devnet.ts";
import * as Wallets from "./wallets.ts";

/**
 * Playwright's own `expect`: `await expect(page.getByRole("alert")).toHaveText("…")` waits. Longer on
 * a fork, whose first reads fetch the state of mainnet slot by slot.
 */
export const expect = baseExpect.configure({
  timeout: process.env["MAINNET_RPC_URL"] ? 60_000 : 15_000,
});

/** The node of a page under test. */
const NODE = "http://127.0.0.1:8545/";

/**
 * A browser profile of its own, as another device has. The first page of a Vite that just started is
 * the slowest thing a test waits for, on a machine that runs other apps beside it: it has a minute.
 */
export const newContext = async (
  browser: Browser,
  options?: BrowserContextOptions,
): Promise<BrowserContext> => {
  const context = await browser.newContext(options);
  context.setDefaultNavigationTimeout(60_000);
  return context;
};

/**
 * `test` for the page of a folder: `test("shows …", async ({ page }) => { … })`. Vite and Chromium
 * start once per file. Each test has a browser profile of its own, and fails on an error that
 * nothing caught in the page. The test opens the page itself: `page.goto("/")`.
 */
export const pageTest = (root: string) =>
  base
    // Vitest reads the names a fixture needs from its first parameter: `{}` is none.
    // oxlint-disable-next-line no-empty-pattern
    .extend("server", { scope: "file" }, async ({}, { onCleanup }) => {
      const server = await createServer({
        root,
        mode: "test",
        logLevel: "error",
        define: { "import.meta.env.VITE_RPC_URL": JSON.stringify(NODE) }, // the test says where it goes
        server: { port: 0, host: "127.0.0.1", hmr: false },
      });
      await server.listen();
      onCleanup(() => server.close());
      return server.resolvedUrls!.local[0]!;
    })
    // oxlint-disable-next-line no-empty-pattern
    .extend("browser", { scope: "file" }, async ({}, { onCleanup }): Promise<Browser> => {
      const browser = await chromium.launch();
      onCleanup(() => browser.close());
      return browser;
    })
    .extend("page", async ({ server, browser }, { onCleanup }): Promise<Page> => {
      const context = await newContext(browser, { baseURL: server });
      const uncaught: Array<Error> = [];
      onCleanup(async () => {
        await context.close();
        baseExpect(uncaught, "errors nothing caught in the page").toEqual([]);
      });
      context.on("weberror", (error) => uncaught.push(error.error()));
      // Playwright answers the preflight of a page itself. Most nodes allow no such header.
      await context.route(
        (url) => url.origin !== new URL(server).origin,
        (route) =>
          "traceparent" in route.request().headers()
            ? route.abort("accessdenied")
            : route.fallback(),
      );
      return context.newPage();
    });

/** What the node does with a request of the page. */
export type Node = "up" | "down" | "busy" | "silent";

class TestWallets extends Context.Service<TestWallets, Wallets.Made>()("examples/TestWallets") {}

const services = <E>(options: Devnet.Options<E>) =>
  Layer.effect(TestWallets, Wallets.make).pipe(Layer.provideMerge(Devnet.layer(options)));

/** The app in a browser, on a chain of its own. */
export interface App {
  readonly page: Page;
  /** The wallets of the page, as a test sees them: `app.wallets.plain.requests`. */
  readonly wallets: Wallets.Wallets;
  /** Runs an effect on the chain of the test: a read, `Anvil.mine`, `wallet.setChain`. */
  readonly run: <A, E>(
    effect: Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>,
  ) => Promise<A>;
  /** Mines a block, and waits until the page has seen it. */
  readonly mine: () => Promise<void>;
  /** Answers the wallet that asks: waits for its window, then clicks. */
  readonly approve: () => Promise<void>;
  readonly reject: () => Promise<void>;
  /** From now on the node answers, refuses the connection, answers 429, or never answers. */
  readonly node: (state: Node) => void;
  /** How many requests the page sent to the node. */
  readonly requests: () => number;
}

/**
 * `test` for an app on the devnet: `test("wraps", async ({ app }) => { … })`. Each test has its own
 * chain and its own wallets, and starts on the page.
 */
export const appTest = <E = never>(root: string, options: Devnet.Options<E> = {}) =>
  pageTest(root).extend("app", async ({ page }, { onCleanup }): Promise<App> => {
    const runtime = ManagedRuntime.make(services(options));
    onCleanup(() => runtime.dispose());

    const context = page.context();
    const made = await runtime.runPromise(TestWallets);
    const url = await Effect.runPromise(
      Wallets.serve(made).pipe(Effect.provideService(Scope.Scope, runtime.scope)),
    );
    await context.addInitScript((url) => Object.assign(window, { __wallets: url }), url);

    const { httpUrl } = await runtime.runPromise(AnvilNode.AnvilNode);
    let state: Node = "up";
    let requests = 0;
    await context.route(`${NODE}**`, (route: Route) => {
      requests += 1;
      if ("traceparent" in route.request().headers()) return route.fallback();
      if (state === "down") return route.abort("connectionrefused");
      if (state === "busy") return route.fulfill({ status: 429, body: "Too many requests" });
      if (state === "silent") return; // until the page goes
      return route.continue({ url: httpUrl });
    });

    /** Every hash the node told the page, that of each block with them. */
    const heard = new Set<string>();
    page.on("response", async (response) => {
      if (!response.url().startsWith(httpUrl)) return;
      const body = await response.text().catch(() => ""); // the page may be gone
      for (const [hash] of body.matchAll(/0x[0-9a-f]{64}/g)) heard.add(hash);
    });

    const answer = (choice: string) => () =>
      page.locator("dialog[data-wallet]").getByRole("button", { name: choice }).click();
    await page.goto("/");
    return {
      page,
      wallets: made.wallets,
      run: (effect) => runtime.runPromise(effect),
      mine: async () => {
        const hash = await runtime.runPromise(
          Effect.andThen(
            Anvil.mine(),
            Effect.map(Eth.getBlockByNumber("latest", false), (head) => head!.hash!),
          ),
        );
        await expect.poll(() => heard.has(hash), { message: `the page reads ${hash}` }).toBe(true);
      },
      approve: answer("Approve"),
      reject: answer("Reject"),
      node: (next) => void (state = next),
      requests: () => requests,
    };
  });
