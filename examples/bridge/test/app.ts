import { fileURLToPath } from "node:url";
import { Effect, ManagedRuntime, Scope } from "effect";
import {
  type App as OneChain,
  expect,
  faster,
  newContext,
  pageTest,
} from "@ethect/examples-devnet/browser";
import * as Wallets from "../../devnet/src/wallets.ts";
import { type Services, World } from "../dev/world.ts";

export { expect };

/** Where the page looks for each chain when nobody says. */
const NODES = { ethereum: "http://127.0.0.1:8545/", l2: "http://127.0.0.1:9545/" };

type Page = OneChain["page"];

/** The page in a browser, on two chains of its own. */
export interface App {
  readonly page: Page;
  readonly world: World["Service"];
  /** Runs an effect on the chains of the test, picked with `Transport.on`. */
  readonly run: <A, E>(effect: Effect.Effect<A, E, Services>) => Promise<A>;
  /** From now on the node of a chain answers, or refuses the connection. */
  readonly node: (chain: keyof typeof NODES, state: "up" | "down") => void;
  /** From now on, time goes this many times faster in the page. */
  readonly faster: (times: number) => Promise<void>;
  readonly approve: () => Promise<void>;
  readonly reject: () => Promise<void>;
  /** Another page on the same chains and wallets, with an empty storage: another device. */
  readonly device: (options?: { readonly timezoneId?: string }) => Promise<Page>;
}

export const test = pageTest(fileURLToPath(new URL("..", import.meta.url))).extend(
  "app",
  async ({ page, browser, server }, { onCleanup }): Promise<App> => {
    const runtime = ManagedRuntime.make(World.layer);
    const devices: Array<ReturnType<Page["context"]>> = [];
    onCleanup(async () => {
      for (const context of devices) await context.close();
      await runtime.dispose();
    });
    const world = await runtime.runPromise(World);
    const wallets = await Effect.runPromise(
      Wallets.serve(world).pipe(Effect.provideService(Scope.Scope, runtime.scope)),
    );

    const states = { ethereum: "up", l2: "up" };
    const prepare = async (context: ReturnType<Page["context"]>) => {
      await context.addInitScript((url) => Object.assign(window, { __wallets: url }), wallets);
      for (const chain of ["ethereum", "l2"] as const) {
        await context.route(`${NODES[chain]}**`, (route) =>
          states[chain] === "down"
            ? route.abort("connectionrefused")
            : route.continue({ url: world.urls[chain] }),
        );
      }
    };
    await prepare(page.context());

    const answer = (choice: string) => () =>
      page.locator("dialog[data-wallet]").getByRole("button", { name: choice }).click();
    await page.goto("/");
    return {
      page,
      world,
      run: (effect) => runtime.runPromise(effect),
      node: (chain, state) => void (states[chain] = state),
      faster: (times) => faster(page.context(), times),
      approve: answer("Approve"),
      reject: answer("Reject"),
      device: async (options = {}) => {
        const context = await newContext(browser, { baseURL: server, ...options });
        devices.push(context);
        await prepare(context);
        return context.newPage();
      },
    };
  },
);
