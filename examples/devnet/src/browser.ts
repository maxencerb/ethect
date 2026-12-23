import { Context, Effect, Layer, ManagedRuntime, Scope } from "effect";
import { type Browser, chromium, type Page, type Route } from "playwright";
import { expect as baseExpect } from "playwright/test";
import { createServer } from "vite-plus";
import { test as base } from "vite-plus/test";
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

/** What the node does with a request of the page. */
export type Node = "up" | "down" | "busy" | "silent";

class TestWallets extends Context.Service<TestWallets, Wallets.Wallets>()("examples/TestWallets") {}

const services = (options: Devnet.Options) =>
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
  /** Answers the wallet that asks: waits for its window, then clicks. */
  readonly approve: () => Promise<void>;
  readonly reject: () => Promise<void>;
  /** From now on the node answers, refuses the connection, answers 429, or never answers. */
  readonly node: (state: Node) => void;
  /** How many requests the page sent to the node. */
  readonly requests: () => number;
}

/** Where an app finds its node when nobody says: what the public URL of the chain `anvil` is. */
const NODE = "http://127.0.0.1:8545/";

/**
 * `test` for the app of a folder: `test("wraps", async ({ app }) => { … })`. Vite and Chromium
 * start once per file. Each test has its own chain, its own wallets and its own browser profile.
 */
export const appTest = (root: string, options: Devnet.Options = {}) =>
  base
    // Vitest reads the names a fixture needs from its first parameter: `{}` is none.
    // oxlint-disable-next-line no-empty-pattern
    .extend("server", { scope: "file" }, async ({}, { onCleanup }) => {
      const server = await createServer({
        root,
        mode: "test",
        logLevel: "error",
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
    .extend("app", async ({ server, browser }, { onCleanup }): Promise<App> => {
      const runtime = ManagedRuntime.make(services(options));
      const context = await browser.newContext();
      const uncaught: Array<Error> = [];
      onCleanup(async () => {
        await context.close();
        await runtime.dispose();
        baseExpect(uncaught, "errors nothing caught in the page").toEqual([]);
      });

      const wallets = await runtime.runPromise(TestWallets);
      const url = await Effect.runPromise(
        Wallets.serve(wallets).pipe(Effect.provideService(Scope.Scope, runtime.scope)),
      );
      await context.addInitScript((url) => Object.assign(window, { __wallets: url }), url);

      const { httpUrl } = await runtime.runPromise(AnvilNode.AnvilNode);
      let state: Node = "up";
      let requests = 0;
      await context.route(`${NODE}**`, (route: Route) => {
        requests += 1;
        // Playwright answers the preflight of a page itself. Most nodes allow no other header.
        if ("traceparent" in route.request().headers()) return route.abort("accessdenied");
        if (state === "down") return route.abort("connectionrefused");
        if (state === "busy") return route.fulfill({ status: 429, body: "Too many requests" });
        if (state === "silent") return; // until the page goes
        return route.continue({ url: httpUrl });
      });

      context.on("weberror", (error) => uncaught.push(error.error()));
      const page = await context.newPage();
      const answer = (choice: string) => () =>
        page.locator("dialog[data-wallet]").getByRole("button", { name: choice }).click();
      await page.goto(server);
      return {
        page,
        wallets,
        run: (effect) => runtime.runPromise(effect),
        approve: answer("Approve"),
        reject: answer("Reject"),
        node: (next) => void (state = next),
        requests: () => requests,
      };
    });
