import { Effect, Layer } from "effect";
import { HtmlServer } from "effect/ui/html";
import { Connection, Transport, Wallets } from "@ethect/core";
import { Headless, WalletButton, WalletUi } from "@ethect/ui";
import { metaMask, rabby, rainbow, zerion } from "@ethect/walletconnect/apps";
// the sources of the drawn list: a program has no way to say which wallets were found
import { Step, WalletListDef } from "../../../../../packages/ui/src/headless/list.def.ts";
import { walletListParts } from "../../../../../packages/ui/src/headless/list.parts.ts";
import { anyDevice } from "../../../../../packages/ui/src/internal/data.ts";
import { walletListOver } from "../../../../../packages/ui/src/internal/list/view.ts";

// The server knows no browser wallets. This list starts with those that a browser would have found.
const wallets = [metaMask, rabby, rainbow, zerion].map(({ id, name, icon }) => ({
  id,
  name,
  icon,
}));
const Found = WalletListDef.make({
  init: () => ({
    state: { ...Headless.start(), wallets },
    device: anyDevice,
    step: Step.Wallets(),
    from: "Wallets",
    isBack: false,
    search: "",
    order: wallets.map(({ id }) => id),
    pressed: null,
    isLong: false,
    isCopied: false,
  }),
  update: ($) => $.model,
  parts: walletListParts,
});
const PreviewList = walletListOver(Found);

// No providers or nodes are needed to draw the disconnected state.
const Page = WalletUi.layer().pipe(
  Layer.provide(Connection.page({ wallets: Wallets.of([]), remember: false })),
  Layer.provide(Transport.chains([])),
);

export const preview = Effect.gen(function* () {
  const button = yield* HtmlServer.renderToHtml(WalletButton, {}, { static: true });
  const list = yield* HtmlServer.renderToHtml(PreviewList, {}, { static: true });
  // one that fails is drawn empty, with a line in the log: the build would go on
  const [failure] = [...button.failures, ...list.failures];
  if (failure !== undefined) return yield* Effect.failCause(failure.cause);
  return { button: button.html, list: list.html };
}).pipe(Effect.orDie, Effect.provide(Page));
