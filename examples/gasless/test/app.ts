import { fileURLToPath } from "node:url";
import { Effect, Exit, Scope } from "effect";
import type { BrowserContext, CDPSession, Page } from "playwright";
import { Address, Tx } from "@ethect/core";
import { AnvilNode } from "@ethect/core/testing";
import { Addresses, Devnet } from "@ethect/examples-devnet";
import { appTest, expect, faster, newContext } from "@ethect/examples-devnet/browser";
import { gasless } from "../contracts/deploy.ts";
import { server } from "../dev/server.ts";

export { expect };

/** A device of a person: a browser with its own storage, and its own passkeys. */
export interface Device {
  readonly page: Page;
  /** From now on the person does, or does not, show their finger. */
  readonly agrees: (yes: boolean) => Promise<void>;
  /** From now on, time goes this many times faster in it. */
  readonly faster: (times: number) => Promise<void>;
  readonly context: BrowserContext;
}

const PER_DAY = 3;

/** The authenticator of a phone or a laptop, played by Chromium. */
const withAuthenticator = async (page: Page) => {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return (isUserVerified: boolean) =>
    cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified });
};

/** The app on a chain of its own, with its server and its gas service, and a person's devices. */
export const test = appTest(fileURLToPath(new URL("..", import.meta.url)), {
  contracts: gasless,
}).extend("person", async ({ app, browser, server: site }, { onCleanup }) => {
  const scope = Effect.runSync(Scope.make());
  const others: Array<BrowserContext> = [];
  onCleanup(async () => {
    await Promise.all(others.map((context) => context.close()));
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });
  const api = await app.run(server({ perDay: PER_DAY }).pipe(Scope.provide(scope)));
  const { httpUrl } = await app.run(AnvilNode.AnvilNode);

  // A passkey is for a domain, and an IP address is none.
  const url = site.replace("127.0.0.1", "localhost");
  const device = async (context: BrowserContext, page: Page): Promise<Device> => {
    await context.route("http://127.0.0.1:8545/**", (route) => route.continue({ url: httpUrl }));
    await context.route("**/api/**", (route) => {
      const { pathname } = new URL(route.request().url());
      return route.continue({ url: `${api}${pathname}` });
    });
    const agrees = await withAuthenticator(page);
    await page.goto(url);
    return {
      page,
      context,
      agrees: async (yes) => void (await agrees(yes)),
      faster: (times) => faster(context, times),
    };
  };
  return {
    app,
    /** Where the server of the app is. */
    api,
    laptop: await device(app.page.context(), app.page),
    /** Another device of theirs, that knows nothing of the first. */
    another: async () => {
      const context = await newContext(browser);
      others.push(context);
      return device(context, await context.newPage());
    },
    /** Somebody sends USDC to the account of a device. */
    fund: async ({ page }: Device, dollars: bigint) => {
      const to = Address.makeUnsafe(await addressOf(page));
      await app.run(Tx.send(Devnet.Dollar(Addresses.USDC).mint(to, dollars * Devnet.DOLLAR)));
      await expect(held(page, "Ready to deposit")).toHaveText(`${dollars} USDC`);
    },
  };
});

export const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
export const addressOf = async (page: Page) =>
  (await page.getByRole("region", { name: "Account" }).locator("code").textContent())!;
export const held = (page: Page, what: "In the vault" | "Ready to deposit") =>
  page.locator("dl div", { hasText: what }).locator("dd");

export const signUp = async ({ page }: Device, name: string) => {
  await page.getByLabel("Name this device").fill(name);
  await button(page, "Create an account").click();
  await expect(held(page, "Ready to deposit")).toHaveText("0 USDC");
};

/** Fills the form, and goes to what there is to agree to. */
export const review = async (page: Page, action: "Deposit" | "Withdraw", amount: string) => {
  await button(page, action).click();
  if (amount === "Max") await button(page, "Max").click();
  else await page.getByLabel("Amount").fill(amount);
  await button(page, "Review").click();
};
export const agree = (page: Page) => button(page, "Confirm with my passkey").click();
export const agreement = (page: Page) => page.getByRole("region", { name: "Confirm" });
export const status = ({ page }: Device) => page.getByRole("status");
