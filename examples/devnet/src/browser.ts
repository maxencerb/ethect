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
import { build as viteBuild, createServer, type InlineConfig, type Plugin } from "vite-plus";
import { test as base } from "vite-plus/test";
import { Anvil, Eth } from "@ethect/core/rpc";
import { AnvilNode } from "@ethect/core/testing";
import * as Devnet from "./devnet.ts";
import * as Wallets from "./wallets.ts";

/**
 * Playwright's own `expect`: `await expect(page.getByRole("alert")).toHaveText("…")` waits, for as
 * long as a slow machine may need. A test that passes does not take longer for it.
 */
export const expect = baseExpect.configure({ timeout: 60_000 });

/** The node of a page under test. */
const NODE = "http://127.0.0.1:8545/";

/** Runs in a page before the app does: its clock, and the timers it starts, go `speed` times faster. */
const clock = (first: number) => {
  const page = window as typeof window & { __speed?: (speed: number) => void };
  if (page.__speed !== undefined) return page.__speed(first);
  let speed = 1;
  const clocks = [Date, performance].map((clock) => {
    const real = clock.now.bind(clock);
    let [then, shown] = [real(), real()];
    clock.now = () => shown + (real() - then) * speed;
    return () => ([shown, then] = [clock.now(), real()]);
  });
  const wait = window.setTimeout.bind(window);
  const sooner = (run: TimerHandler, ms = 0, ...args: Array<unknown>) =>
    wait(run, ms / speed, ...args);
  window.setTimeout = sooner as typeof window.setTimeout;
  page.__speed = (next) => {
    for (const keep of clocks) keep(); // what the clock shows does not jump
    speed = next;
  };
  page.__speed(first);
};

/**
 * From now on, time goes this many times faster in the pages of a context, and in those it opens. A
 * page that asks again every fifteen seconds does so every three, at a speed of 5. It gives up on its
 * node sooner too: much faster, and a slow machine never answers in time.
 */
export const faster = async (context: BrowserContext, speed: number): Promise<void> => {
  await context.addInitScript(clock, speed);
  await Promise.all(
    context.pages().flatMap((page) => page.frames().map((frame) => frame.evaluate(clock, speed))),
  );
};

/** A browser profile of its own, as another device has. A page, and a click, have a minute. */
export const newContext = async (
  browser: Browser,
  options?: BrowserContextOptions,
): Promise<BrowserContext> => {
  const context = await browser.newContext(options);
  context.setDefaultTimeout(60_000);
  return context;
};

/** The files of an app as `vp build` makes them, by their path. */
const build = async (config: InlineConfig): Promise<ReadonlyMap<string, string>> => {
  const built = await viteBuild({
    ...config,
    mode: "test",
    logLevel: "error",
    define: { "import.meta.env.VITE_RPC_URL": JSON.stringify(NODE) }, // the test says where it goes
    build: { write: false, minify: false, reportCompressedSize: false, modulePreload: false },
  });
  const { output } = built as Extract<typeof built, { output: unknown }>;
  return new Map(
    output.map((file) => [
      `/${file.fileName}`,
      file.type === "chunk" ? file.code : String(file.source),
    ]),
  );
};

const TYPES: Record<string, string> = { js: "text/javascript", css: "text/css" };

/**
 * Answers with the files of a build, and gives its page in place of the one Vite would make, to a
 * server that renders in it too. What a build does not have is for the plugins of the app.
 */
const serving = (files: ReadonlyMap<string, string>): Plugin => ({
  name: "built",
  configureServer: ({ middlewares }) =>
    void middlewares.use((request, response, next) => {
      const { pathname } = new URL(request.url!, "http://localhost");
      const file = files.get(pathname);
      const type = TYPES[pathname.split(".").at(-1)!];
      if (file === undefined || type === undefined) return next();
      response.setHeader("content-type", type).end(file);
    }),
  transformIndexHtml: {
    order: "post",
    // A page a plugin answers with, `/stand-ins/safe.html`, stays as it is.
    handler: (html, { path }) => files.get(path.endsWith(".html") ? path : "/index.html") ?? html,
  },
});

/**
 * Chromium and the servers are started once for a worker of Vitest, which runs one test file after
 * another, and they end with its process.
 */
let chrome: Promise<Browser> | undefined;
const servers = new Map<string, Promise<string>>();

/**
 * Serves the app of a folder, and gives its address. The app is built, and its files stay in memory:
 * a page asks for three of them, where `vp dev` has hundreds. The rest is `vp dev`: what a plugin of
 * the app answers, such as an API, is there.
 */
export const serve = (config: InlineConfig & { readonly root: string }): Promise<string> => {
  const start = async () => {
    const server = await createServer({
      ...config,
      mode: "test",
      logLevel: "error",
      server: { port: 0, host: "127.0.0.1", hmr: false, watch: null, preTransformRequests: false },
      optimizeDeps: { noDiscovery: true, include: [] },
      plugins: [serving(await build(config))],
    });
    await server.listen();
    return server.resolvedUrls!.local[0]!;
  };
  const url = servers.get(config.root) ?? start();
  servers.set(config.root, url);
  return url;
};

/**
 * `test` for the page of a folder: `test("shows …", async ({ page }) => { … })`. Each test has a
 * browser profile of its own, and fails on an error that nothing caught in the page. The test opens
 * the page itself: `page.goto("/")`.
 */
export const pageTest = (root: string) =>
  base
    // Vitest reads the names a fixture needs from its first parameter: `{}` is none.
    // oxlint-disable-next-line no-empty-pattern
    .extend("server", { scope: "file" }, ({}) => serve({ root }))
    // oxlint-disable-next-line no-empty-pattern
    .extend("browser", { scope: "file" }, ({}) => (chrome ??= chromium.launch()))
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
  /** From now on, time goes this many times faster in the page. */
  readonly faster: (times: number) => Promise<void>;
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
    await context.route(`${NODE}**`, (route: Route) => {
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
      faster: (times) => faster(context, times),
    };
  });
