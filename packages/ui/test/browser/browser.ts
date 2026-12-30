/**
 * Pages of an app in a browser, and who uses them. The app is one of `pages/`, built with the packages
 * as they are published. Nothing is asked of the network: the app is at `https://app.test`, and each
 * other address is a blank page.
 *
 * The browser is Chromium. `ENGINE=webkit` is that of Safari, and `ENGINE=firefox` that of Firefox: a
 * test that cannot hold in one of them says why.
 */
import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  chromium,
  devices,
  firefox,
  type Page,
  type Route,
  webkit,
} from "playwright";
import { expect as baseExpect } from "playwright/test";
import { build as viteBuild } from "vite-plus";
import { test as base } from "vite-plus/test";
import { asRead, older } from "./older.ts";
import type { Hand } from "./pages/app.ts";

/** Playwright's own `expect`: it waits, and longer on the slow machines of CI. */
const patience = process.env["CI"] ? 30_000 : 5_000;
export const expect = baseExpect.configure({ timeout: patience });

const ORIGIN = "https://app.test";

const engines = { chromium, firefox, webkit };
export const ENGINE = (process.env["ENGINE"] ?? "chromium") as keyof typeof engines;

/** A phone with no extension. Safari's name is enough: what differs is read from it. */
export const iPhone: BrowserContextOptions = devices["iPhone 15"]!;
const computer: BrowserContextOptions = { viewport: { width: 1280, height: 800 } };

/** What the scripts are built for. React and effect/ui check the most in development. */
type Mode = "development" | "production";

/** The scripts of `pages/`, by their name, as an app ships them. */
const build = async (mode: Mode): Promise<ReadonlyMap<string, string>> => {
  const built = await viteBuild({
    root: new URL("pages", import.meta.url).pathname,
    logLevel: "error",
    define: { "process.env.NODE_ENV": JSON.stringify(mode) },
    build: {
      write: false,
      reportCompressedSize: false,
      modulePreload: false,
      rolldownOptions: {
        input: {
          tag: "tag.ts",
          react: "react.tsx",
          hydrate: "hydrate.ts",
          form: "form.ts",
          own: "own.ts",
          "own-list": "own-list.ts",
          "own-react": "own-react.tsx",
        },
        output: { entryFileNames: "[name].js", assetFileNames: "[name][extname]" },
      },
    },
  });
  const { output } = built as Extract<typeof built, { output: unknown }>;
  return new Map(
    output.map((file) => [
      `/${file.fileName}`,
      file.type === "chunk" ? file.code : String(file.source),
    ]),
  );
};

/** Built and launched once for a worker of Vitest. They end with its process. */
const files: Partial<Record<Mode, ReturnType<typeof build>>> = {};
let browser: Promise<Browser> | undefined;

/** The apps that bring the styles of their button. */
const STYLED = {
  hydrate: "styles.css",
  form: "styles.css",
  own: "own.css",
  "own-list": "styles.css",
};

/** What a page is made of. */
export interface Html {
  /** The script of the app, one of `pages/`. */
  readonly app?: "tag" | "react" | "hydrate" | "form" | "own" | "own-list" | "own-react";
  readonly head?: string;
  readonly body?: string;
  readonly lang?: string;
}

const write = ({
  app = "tag",
  body = "<ethect-wallet></ethect-wallet>",
  head = "",
  lang = "en",
}: Html) =>
  `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Orchard</title>
    ${app in STYLED ? `<link rel="stylesheet" href="/${STYLED[app as keyof typeof STYLED]}">` : ""}
    ${head}
    <script type="module" src="/${app}.js"></script>
  </head>
  <body>${body}</body>
</html>`;

const TYPES: Record<string, string> = { js: "text/javascript", css: "text/css" };

type Asked = { readonly id: number; readonly method: string };

/** The node of a chain, at `/node/<chain>`, with one ether on each account. */
const node = (route: Route, chainId: number) => {
  const answers: Record<string, string> = {
    eth_chainId: `0x${chainId.toString(16)}`,
    eth_getBalance: "0xde0b6b3a7640000",
  };
  const answer = ({ id, method }: Asked) => ({
    jsonrpc: "2.0",
    id,
    result: answers[method] ?? null,
  });
  const asked = route.request().postDataJSON() as Asked | ReadonlyArray<Asked>;
  return route.fulfill({ json: "length" in asked ? asked.map(answer) : answer(asked) });
};

/** A page that is open, in a browser profile of its own. */
export interface Visit {
  readonly page: Page;
  /**
   * Runs in the page with the hand of the test, as a program of the app does. With `page.evaluate`
   * Chromium believes that the person pressed something. `given` is what it needs of the test: the
   * function goes there as its text.
   */
  readonly hand: <A, B = undefined>(
    run: (hand: Hand, given: B) => A | Promise<A>,
    given?: B,
  ) => Promise<A>;
  /** The addresses that were opened outside of the app, in a window of their own, in order. */
  readonly opened: ReadonlyArray<string>;
  /** All that was written in the console, of any kind. */
  readonly logged: ReadonlyArray<string>;
}

/** Opens a page. `html` may be a function: a server that writes it for each visit, with its cookies. */
export type Open = (
  html?: Html | ((cookies: string) => Promise<Html>),
  options?: BrowserContextOptions & {
    readonly headers?: Record<string, string>;
    /** Default: `"development"`. */
    readonly mode?: Mode;
    /** Whether the browser is one of the summer of 2023. */
    readonly isOld?: boolean;
  },
) => Promise<Visit>;

/** What the page has once nothing is open over it: it scrolls, and all of it can be read and pressed. */
export const isFree = (page: Page): Promise<boolean> =>
  page.evaluate(
    () =>
      document.querySelector("[inert], [aria-hidden='true']") === null &&
      [document.documentElement, document.body].every(
        (element) => getComputedStyle(element).overflowY !== "hidden",
      ),
  );

/** What has the focus, in the tag too: the text of it. */
export const focused = (page: Page): Promise<string> =>
  page.evaluate(() => {
    let at = document.activeElement;
    while (at?.shadowRoot?.activeElement != null) at = at.shadowRoot.activeElement;
    return at === document.body ? "" : (at?.getAttribute("aria-label") ?? at?.textContent ?? "");
  });

/** The key that goes to the next control. In Safari the key alone stops at fields, and at no button. */
export const NEXT = ENGINE === "webkit" ? "Alt+Tab" : "Tab";

/**
 * What has the focus again, once what opened with a press on a button is closed: that button. Safari
 * gives a button that is pressed no focus, and there is none to give back.
 */
export const pressed = (button: string): string => (ENGINE === "webkit" ? "" : button);

/** The person connects MetaMask, from the button. */
export const connect = async ({ hand, page }: Visit): Promise<void> => {
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "MetaMask" }).click();
  await expect.poll(() => hand(({ metamask }) => metamask.asked)).toHaveLength(1);
  await hand(({ metamask }) => metamask.yes());
  await expect(page.getByRole("dialog")).toBeHidden();
};

/** `test("connects", async ({ open }) => { … })`. It fails on an error that nothing caught in a page. */
export const test = base
  // Vitest reads the names a fixture needs from its first parameter: `{}` is none.
  // oxlint-disable-next-line no-empty-pattern
  .extend("open", async ({}, { onCleanup }): Promise<Open> => {
    const wrong: Array<string> = [];
    const contexts: Array<BrowserContext> = [];
    onCleanup(async () => {
      await Promise.all(contexts.map((context) => context.close()));
      baseExpect(wrong, "errors that nothing caught").toEqual([]);
    });
    return async (html = {}, { headers = {}, isOld, mode, ...options } = computer) => {
      const built = await (files[mode ?? "development"] ??= build(mode ?? "development"));
      // A person's browser blocks a window that no press opened. Playwright's does not, and Chromium
      // alone can be told to.
      browser ??= engines[ENGINE].launch(
        ENGINE === "chromium" ? { ignoreDefaultArgs: ["--disable-popup-blocking"] } : {},
      );
      // Firefox has no phone to show: the page is as narrow, and is touched
      const { isMobile, ...narrow } = options;
      const context = await (
        await browser
      ).newContext(ENGINE === "firefox" ? narrow : { ...narrow, isMobile: isMobile === true });
      contexts.push(context);
      if (isOld === true) await context.addInitScript(older);
      context.setDefaultTimeout(patience);
      context.on("weberror", (one) => {
        const { message, stack } = one.error();
        // Safari says so of any element that is measured as it moves. Nothing went wrong
        if (!message.startsWith("ResizeObserver loop completed")) wrong.push(`${message} ${stack}`);
      });
      const logged: Array<string> = [];
      context.on("console", (message) => {
        logged.push(message.text());
        if (message.type() === "error") wrong.push(message.text());
      });
      const opened: Array<string> = [];
      await context.route("**/*", async (route) => {
        const { origin, pathname } = new URL(route.request().url());
        if (origin !== ORIGIN) {
          opened.push(route.request().url());
          return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
        }
        if (pathname.startsWith("/node/")) return node(route, Number(pathname.split("/").at(-1)));
        const file = built.get(pathname);
        if (file !== undefined) {
          const body = isOld === true ? asRead(file) : file;
          return route.fulfill({ contentType: TYPES[pathname.split(".").at(-1)!]!, body });
        }
        if (pathname !== "/") return route.fulfill({ status: 404 });
        const cookies = (await context.cookies(ORIGIN)).map(
          ({ name, value }) => `${name}=${value}`,
        );
        const page = write(typeof html === "function" ? await html(cookies.join("; ")) : html);
        return route.fulfill({ contentType: "text/html", headers, body: page });
      });
      const page = await context.newPage();
      const session = ENGINE === "chromium" ? await context.newCDPSession(page) : undefined;
      await page.goto(`${ORIGIN}/`);
      const hand: Visit["hand"] = async (run, given) => {
        const expression = `(${String(run)})(window.hand, ${JSON.stringify(given)})`;
        if (session === undefined) return page.evaluate(expression);
        const { exceptionDetails, result } = await session.send("Runtime.evaluate", {
          expression,
          awaitPromise: true,
          returnByValue: true,
          userGesture: false,
        });
        if (exceptionDetails !== undefined) {
          throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        }
        return result.value;
      };
      return { page, hand, opened, logged };
    };
  });
