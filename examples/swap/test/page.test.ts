import { existsSync } from "node:fs";
import { NodeServices } from "@effect/platform-node";
import { layer } from "@effect/vitest";
import { Context, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Anvil } from "@ethect/core/rpc";
import { chromium, type Page } from "playwright";
import { start } from "../dev/start.ts";

/** A page on the app that `vp run dev` starts, and what its user answers to the next prompts. */
class Opened extends Context.Service<
  Opened,
  {
    readonly page: Page;
    readonly user: { accepts: (question: string) => boolean };
    readonly node: Layer.Layer<Transport.Transport, Transport.UnknownChain>;
  }
>()("test/Opened") {}

const Browser = Layer.effect(
  Opened,
  Effect.gen(function* () {
    const app = yield* start;
    const browser = yield* Effect.acquireRelease(
      Effect.promise(() => chromium.launch()),
      (browser) => Effect.promise(() => browser.close()),
    );
    const page = yield* Effect.promise(() => browser.newPage());
    page.setDefaultTimeout(15_000);
    const user = { accepts: (_question: string) => true };
    page.on("dialog", (dialog) =>
      user.accepts(dialog.message()) ? dialog.accept() : dialog.dismiss(),
    );
    yield* Effect.promise(() => page.goto(app.page));
    const node = Transport.layer(anvil.pipe(Transport.http(app.node))).pipe(
      Layer.provide(FetchHttpClient.layer),
    );
    return { page, user, node };
  }),
).pipe(Layer.provide(Layer.merge(NodeServices.layer, FetchHttpClient.layer)));

/** Fills the form and swaps. */
const swap = async (page: Page, amount: string, from: string, to: string) => {
  await page.getByLabel("Token to pay").selectOption(from);
  await page.getByLabel("Token to receive").selectOption(to);
  await page.getByLabel("You pay").fill(amount);
  await page.getByRole("button", { name: "Swap", exact: true }).click();
};
const says = (page: Page, text: string | RegExp) =>
  page.getByRole("status").getByText(text).waitFor();

// Playwright's browser is not installed with the packages: `vpx playwright install chromium`.
const installed = existsSync(chromium.executablePath());

layer(Browser, { excludeTestServices: true, timeout: "60 seconds" })("the page", (it) => {
  it.effect.skipIf(!installed)("connects, and swaps a token in three prompts", () =>
    Effect.gen(function* () {
      const { page } = yield* Opened;
      yield* Effect.promise(async () => {
        await page.getByRole("button", { name: "Connect a wallet" }).waitFor();
        await page.getByRole("button", { name: "Connect Local wallet" }).click();
        await swap(page, "1000", "USDC", "WETH");
        await says(page, /^Swapped 1000 USDC for 0\.\d+ WETH\.$/);
      });
    }),
  );

  it.effect.skipIf(!installed)("says what went wrong, and takes the next try", () =>
    Effect.gen(function* () {
      const { page, user } = yield* Opened;
      yield* Effect.promise(async () => {
        user.accepts = () => false;
        await swap(page, "1", "ETH", "USDC");
        await says(page, "You declined in your wallet. Nothing was sent.");
        user.accepts = () => true;
        await page.getByRole("button", { name: "Swap", exact: true }).click();
        await says(page, /^Swapped 1 ETH for/);
        await page.getByLabel("You pay").fill("99999999");
        await page.getByRole("button", { name: "Not enough ETH" }).waitFor();
        await page.getByLabel("Token to pay").selectOption("LONELY");
        await page.getByLabel("You pay").fill("1");
        await page.getByRole("button", { name: "No pool for this swap" }).waitFor();
      });
    }),
  );

  it.effect.skipIf(!installed)("finds its transaction again after a reload", () =>
    Effect.gen(function* () {
      const { page, node } = yield* Opened;
      yield* Effect.provide(Anvil.setIntervalMining(0), node);
      yield* Effect.provide(Anvil.setAutomine(false), node);
      yield* Effect.promise(async () => {
        await swap(page, "2", "ETH", "USDC");
        await says(page, "Swapping…");
        await page.reload();
        await says(page, "Your last transaction is on its way…");
      });
      yield* Effect.provide(Anvil.setAutomine(true), node);
      yield* Effect.provide(Anvil.mine(1), node);
      yield* Effect.promise(() => says(page, "Your last transaction is done."));
    }),
  );
});
