import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Effect, Layer, ManagedRuntime, Scope } from "effect";
import { KeyValueStore } from "effect/persistence";
import { Socket } from "effect/socket";
import type { BrowserContext, Page } from "playwright";
import { type Chain, Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { AnvilNode } from "@ethect/core/testing";
import { WalletConnect } from "@ethect/walletconnect";
import { Relay } from "@ethect/walletconnect/relay";
import { Devnet } from "@ethect/examples-devnet";
import { expect, faster, newContext, pageTest, serve } from "@ethect/examples-devnet/browser";
import { relay, shop } from "../dev.ts";

export { expect };

const WALLET = fileURLToPath(new URL("..", import.meta.url));

// Where the pages look for the node and the relay when nobody says. Each test has its own of both.
const NODE = "http://127.0.0.1:8545/";
const RELAY = "ws://localhost:8787";

export const PASSWORD = "correct horse battery";

/** The key of a wallet that was made before. This file opens at once: a real one takes a second. */
const KEY = readFileSync(new URL("key.json", import.meta.url), "utf8");

const services = Devnet.layer();

/** An app in Node, for what a shop would never ask. */
export interface TestApp {
  readonly uri: string;
  /** Waits for the wallet to say yes. */
  readonly session: Promise<WalletConnect.Session>;
  /** Asks the wallet. A refusal is a value here: `{ code, message }`. */
  readonly ask: (method: string, params: unknown) => Promise<unknown>;
}

export interface World {
  /** The wallet of a person who has a key, open. */
  readonly wallet: Page;
  readonly address: string;
  /** Another tab of the wallet, or the same one after a restart: it asks for the password. */
  readonly tab: () => Promise<Page>;
  /** The shop, in a browser of its own. */
  readonly shop: () => Promise<Page>;
  readonly app: (
    of?: Partial<WalletConnect.Metadata> & { readonly chains?: readonly [Chain.Chain] },
  ) => Promise<TestApp>;
  readonly run: <A, E>(effect: Effect.Effect<A, E, Layer.Success<typeof services>>) => Promise<A>;
  /** From now on: for the node, for what is sent to it, for the relay. */
  readonly node: (state: "up" | "silent" | "loses") => void;
  readonly relay: (state: "up" | "down") => void;
  /** From now on, time goes this many times faster in the wallet. */
  readonly faster: (times: number) => Promise<void>;
}

/** Opens a wallet that has a key already. */
export const unlock = async (page: Page, password = PASSWORD) => {
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Open" }).click();
};

export const test = pageTest(WALLET)
  // oxlint-disable-next-line no-empty-pattern
  .extend("shopUrl", { scope: "file" }, ({}) => serve(shop))
  .extend("world", async ({ page, server, browser, shopUrl }, { onCleanup }): Promise<World> => {
    const runtime = ManagedRuntime.make(services);
    const opened: Array<() => Promise<void>> = [() => runtime.dispose()];
    onCleanup(async () => {
      for (const close of opened.reverse()) await close();
    });
    const { httpUrl } = await runtime.runPromise(AnvilNode.AnvilNode);
    const relayUrl = await Effect.runPromise(
      Effect.provideService(relay({ url: RELAY }), Scope.Scope, runtime.scope),
    );

    let node: Parameters<World["node"]>[0] = "up";
    let carrier: Parameters<World["relay"]>[0] = "up";
    const carried = new Set<() => Promise<void>>();
    const reach = async (context: BrowserContext) => {
      await context.route(`${NODE}**`, async (route) => {
        if (node === "silent") return; // until the page goes
        const isSent = route.request().postData()?.includes("eth_sendRawTransaction");
        if (node === "loses" && isSent) return void (await route.fetch({ url: httpUrl }));
        return route.continue({ url: httpUrl });
      });
      await context.routeWebSocket(`${RELAY}/**`, (socket) => {
        if (carrier === "down") return void socket.close();
        carried.add(() => socket.close());
        const real = new WebSocket(socket.url().replace(RELAY, relayUrl));
        const early: Array<string> = [];
        socket.onMessage((message) =>
          real.readyState === WebSocket.OPEN
            ? real.send(String(message))
            : early.push(String(message)),
        );
        real.onopen = () => early.forEach((message) => real.send(message));
        real.onmessage = ({ data }) => socket.send(data);
        real.onclose = () => void socket.close();
        socket.onClose(() => real.close());
      });
    };

    await reach(page.context());
    const localStorage = [{ name: "wallet.key", value: KEY }];
    const origin = new URL(server).origin;
    await page.context().setStorageState({ cookies: [], origins: [{ origin, localStorage }] });
    await page.goto("/");
    await unlock(page);
    const address = await page.getByLabel("Account").locator("code").innerText();

    return {
      wallet: page,
      address,
      run: (effect) => runtime.runPromise(effect),
      node: (next) => void (node = next),
      relay: (next) => {
        carrier = next;
        if (next === "up") return;
        for (const close of carried) void close();
        carried.clear();
      },
      faster: (times) => faster(page.context(), times),
      tab: async () => {
        const tab = await page.context().newPage();
        await tab.goto("/");
        return tab;
      },
      shop: async () => {
        const context = await newContext(browser, { baseURL: shopUrl });
        opened.push(() => context.close());
        await reach(context);
        const page = await context.newPage();
        await page.goto("/");
        await expect(page.locator("#link")).toHaveText(/^wc:/);
        return page;
      },
      app: async ({ chains = [anvil] as const, ...of } = {}) => {
        const metadata = {
          name: "Test app",
          description: "",
          url: "https://example.com",
          icons: [],
        };
        const program = ManagedRuntime.make(
          WalletConnect.onRelay({ metadata: { ...metadata, ...of }, chains }).pipe(
            Layer.provide(Relay.webSocket(RELAY)),
            Layer.provide(KeyValueStore.layerMemory),
            Layer.provide(
              Layer.succeed(Socket.WebSocketConstructor)(
                (url) => new WebSocket(url.replace(RELAY, relayUrl)),
              ),
            ),
          ),
        );
        opened.push(() => program.dispose());
        const { uri, approval } = await program.runPromise(WalletConnect.connect());
        const session = program.runPromise(approval);
        session.catch(() => {}); // a test that refuses does not look at it
        return {
          uri,
          session,
          ask: async (method, params) =>
            (await session).request({ method, params } as never).catch((error: unknown) => {
              const { code, message } = error as { code: number; message: string };
              return { code, message };
            }),
        };
      },
    };
  });

/** Pastes a link in the wallet. */
export const paste = async (wallet: Page, uri: string) => {
  await wallet.getByLabel("Link of an app").fill(uri);
  await wallet.getByRole("button", { name: "Connect", exact: true }).first().click();
};

export const question = (wallet: Page) => wallet.getByRole("dialog");
/** Answers the question that is open. */
export const say = (wallet: Page, answer: string) =>
  question(wallet).getByRole("button", { name: answer, exact: true }).click();

/** Connects an app: the link is pasted, and the person says yes. */
export const connect = async (wallet: Page, uri: string) => {
  await paste(wallet, uri);
  await say(wallet, "Connect");
  await expect(wallet.getByRole("status")).toHaveText(/^Connected to/);
};

export const linkOf = (shop: Page) => shop.locator("#link").innerText();
/** Ten ether from the button that a local chain has. */
export const fund = async (wallet: Page) => {
  await wallet.getByRole("button", { name: "Get 10 test ether" }).click();
  await expect(wallet.getByLabel("Account").locator("strong")).toHaveText("10 ETH");
};
