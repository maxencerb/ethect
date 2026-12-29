/**
 * The wallet button and the programs of its guides, over wallets and networks that are made up.
 * `WalletDemo.astro` loads this file when somebody asks for it.
 */
import { Effect, Layer, ManagedRuntime } from "effect";
import { Connection, Signer } from "@ethect/core";
import { base } from "@ethect/core/chains";
import { WalletUi } from "@ethect/ui";
import { MadeUpNetworks, MadeUpWallets } from "./made-up.ts";

const runtime = ManagedRuntime.make(
  WalletUi.element().pipe(
    // nothing is kept: the next visit starts anew
    Layer.provideMerge(Connection.page({ wallets: MadeUpWallets, remember: false })),
    Layer.provideMerge(MadeUpNetworks),
  ),
);

const sign = Effect.gen(function* () {
  yield* WalletUi.connect;
  const signature = yield* Signer.signMessage("I was here");
  return `Signed: ${signature.slice(0, 14)}…`;
}).pipe(
  Effect.catchTag("SignerRejected", () => Effect.succeed("Not signed")),
  Effect.catch(({ message }) => Effect.succeed(message)),
);

const playOnBase = Effect.gen(function* () {
  yield* WalletUi.connect;
  yield* Connection.switchChain(base);
  return "You are on Base";
}).pipe(
  Effect.catchTag("SignerRejected", () => Effect.succeed("You stay where you are")),
  Effect.catch(({ message }) => Effect.succeed(message)),
);

/** Puts the button in the page of the demo, has the two others run their program, and opens the list. */
export const start = (page: Element): Promise<void> => {
  const status = page.querySelector("[role=status]")!;
  for (const [button, program] of [
    ["[data-sign]", sign],
    ["[data-play]", playOnBase],
  ] as const) {
    page.querySelector(button)!.addEventListener("click", async () => {
      status.textContent = await runtime.runPromise(program);
    });
  }
  return runtime.runPromise(WalletUi.open("wallets"));
};
