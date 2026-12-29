import { Effect } from "effect";
import { Transport } from "@ethect/core";
import { Anvil, Eth } from "@ethect/core/rpc";
import { TestSigner } from "@ethect/core/testing";
import { ethereum, l2 } from "../src/chains.ts";
import { TOKENS } from "../src/tokens.ts";
import { type App, expect } from "./app.ts";

// What a person does on the page, and what happens on the chains meanwhile.

export const HOUR = 3_600;
export const DAY = 24 * HOUR;
export const ETHER = 10n ** 18n;
export const [, CBETH, USDC] = TOKENS;

export const connect = async (app: App, wallet: string) => {
  await app.page.getByRole("button", { name: "Connect wallet" }).click();
  await app.page.getByRole("dialog").getByRole("button", { name: wallet }).click();
  await app.approve();
  await expect(app.page.getByRole("form", { name: "Move" })).toBeVisible();
};
/** The button that says on which chain the wallet is. */
export const network = ({ page }: App, chain: { readonly name: string }) =>
  page.getByRole("button", { name: `${chain.name} Switch network` });

export const fill = async ({ page }: App, to: string, token: string, amount: string) => {
  await page.getByRole("button", { name: `To ${to}`, exact: true }).click();
  await page.getByLabel("Token").selectOption(token);
  await page.getByLabel("Amount").fill(amount);
};
export const move = ({ page }: App, to: string) =>
  page.getByRole("button", { name: `Move to ${to}` }).click();
export const card = ({ page }: App) => page.getByRole("article").first();
export const step = (app: App) => card(app).locator("[aria-current=step]");
export const act = (app: App, name: string) => card(app).getByRole("button", { name }).click();

/** Six blocks, so that the page believes them, then what the sequencer does. */
export const carry = (app: App) =>
  app.run(
    Effect.gen(function* () {
      yield* Anvil.mine(6).pipe(Transport.on(ethereum));
      yield* app.world.rollup.derive();
    }),
  );
export const forward = (app: App, seconds: number) => app.run(app.world.rollup.forward(seconds));

/** How many transactions the first account has in the blocks of Ethereum. */
export const sent = ({ run, world }: App) =>
  run(Eth.getTransactionCount(world.accounts.alice, "latest").pipe(Transport.on(ethereum)));

/** Starts a withdrawal of an ether from the page, and waits for its second step. */
export const start = async (app: App) => {
  await connect(app, "Batching Wallet");
  await fill(app, ethereum.name, "ETH", "1");
  await expect(app.page.getByText(`Later, on ${ethereum.name}`)).toBeVisible();
  await expect(network(app, ethereum)).toBeVisible();
  await move(app, ethereum.name);
  await app.approve(); // the wallet goes to the L2
  await expect(network(app, l2)).toBeVisible();
  await app.approve();
  await expect(step(app)).toContainText("hears of it");
};

/** Sends from an account of the test, with no wallet. */
export const as = <A, E, R>(
  account: "alice" | "bob" | "carol" | "dave",
  app: App,
  effect: Effect.Effect<A, E, R>,
) =>
  Effect.provide(
    effect,
    TestSigner.layer({ unattended: true, accounts: [app.world.accounts[account]] }),
  );
