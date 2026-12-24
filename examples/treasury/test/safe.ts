import { fileURLToPath } from "node:url";
import { Effect, Exit, Scope } from "effect";
import type { Address } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { AnvilNode } from "@ethect/core/testing";
import { type App, appTest } from "@ethect/examples-devnet/browser";
import { names } from "../contracts/deploy.ts";
import * as SafeWallet from "../safe/SafeWallet.ts";

type Page = App["page"];
export type Frame = ReturnType<Page["frameLocator"]>;
type Route = Parameters<Parameters<Page["route"]>[1]>[0];

/** What an owner sees: Safe{Wallet}, with the app in its frame. */
export interface Seen {
  readonly page: Page;
  readonly app: Frame;
}

export interface Opened extends Seen {
  readonly safe: SafeWallet.SafeWallet;
  /** The accounts of olivia.eth, omar.eth and oscar.eth. */
  readonly people: ReadonlyArray<Address.Address>;
  /** Another owner opens the app, in a browser of their own. */
  readonly another: () => Promise<Seen>;
}

const SAFE = "https://app.safe.global";
const SERVICE = "https://api.safe.global/queue";
/** The node of the page: what the public URL of the chain `anvil` is. */
const NODE = "http://127.0.0.1:8545/";

type Options = Omit<SafeWallet.Options, "app" | "owners"> & {
  readonly owners?: number;
  /** How long Safe{Wallet} takes to answer the app at all, in milliseconds. */
  readonly silentFor?: number;
  /** How many times faster time goes in the page. */
  readonly faster?: number;
  /** What Safe's service answers in the place of its queue. */
  readonly service?: () => { readonly status: number; readonly body?: string } | undefined;
};

/** Has a server here answer in the place of a site. Nobody waits for it once the test is over. */
const pass = async (route: Route, site: string, local: string) => {
  const url = route.request().url().replace(site, local);
  await route
    .fetch({ url })
    .then((response) => route.fulfill({ response }))
    .catch(() => {});
};

/** Time in a page, some times faster: Safe's service is asked every 15 seconds. */
const hurried = (faster: number) => {
  const wait = window.setTimeout.bind(window);
  const sooner = (run: TimerHandler, ms = 0) => wait(run, ms / faster);
  window.setTimeout = sooner as typeof window.setTimeout;
  for (const clock of [Date, performance]) {
    const now = clock.now.bind(clock);
    const start = now();
    clock.now = () => start + (now() - start) * faster;
  }
};

/**
 * `appTest`, with `inSafe`: opens the app in a Safe of as many owners as asked, olivia.eth, omar.eth
 * and oscar.eth. The site and the service of Safe are at their real addresses, and answered here.
 */
export const test = appTest(fileURLToPath(new URL("..", import.meta.url)), {
  contracts: names,
}).extend("inSafe", async ({ app, browser }, { onCleanup }) => {
  const scope = Scope.makeUnsafe();
  const browsers: Array<ReturnType<Page["context"]>> = [];
  onCleanup(async () => {
    await Promise.all(browsers.map((context) => context.close()));
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  return async (options: Options = {}): Promise<Opened> => {
    const { faster = 1, owners = 3, service, silentFor = 0, ...rest } = options;
    const url = new URL("/", app.page.url()).href;
    const { people, safe, local, node } = await app.run(
      Effect.gen(function* () {
        const people = (yield* Eth.accounts()).slice(4, 7);
        const safe = yield* SafeWallet.make({
          app: { name: "Pay a list", url },
          owners: people.slice(0, owners),
          ...rest,
        });
        const { httpUrl: node } = yield* AnvilNode.AnvilNode;
        return { people, safe, node, local: yield* SafeWallet.serve({ home: safe }) };
      }).pipe(Effect.provideService(Scope.Scope, scope)),
    );
    const see = async (page: Page): Promise<Seen> => {
      const context = page.context();
      // Chromium asks its user before a public site shows a page of their own machine.
      await context.grantPermissions(["local-network-access"]);
      await context.addInitScript(hurried, faster);
      let speaksAt: number | undefined;
      await context.route(`${SAFE}/**`, async (route) => {
        if (route.request().url().endsWith("/ask")) {
          speaksAt ??= Date.now() + silentFor;
          await new Promise((done) => setTimeout(done, speaksAt! - Date.now()));
        }
        return pass(route, SAFE, local);
      });
      await context.route(`${SERVICE}/**`, (route) => {
        const answer = service?.();
        const headers = { "access-control-allow-origin": "*" };
        return answer ? route.fulfill({ ...answer, headers }) : pass(route, SERVICE, local);
      });
      await page.goto(`${SAFE}/home/`);
      return { page, app: page.frameLocator("iframe") };
    };
    const another = async () => {
      const context = await browser.newContext();
      browsers.push(context);
      await context.route(`${NODE}**`, (route) => route.continue({ url: node }));
      return see(await context.newPage());
    };
    return { ...(await see(app.page)), safe, people, another };
  };
});
