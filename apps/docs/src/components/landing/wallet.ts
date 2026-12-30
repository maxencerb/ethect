import { Effect, Layer } from "effect";
import { HtmlServer } from "effect/ui/html";
import { Connection, Transport, Wallets } from "@ethect/core";
import { WalletButton, WalletList, type WalletListProps, WalletUi } from "@ethect/ui";
import { metaMask, rabby, rainbow, zerion } from "@ethect/walletconnect/apps";

// The server knows no browser wallets. Give the list the same message it gets after discovery.
const wallets = [metaMask, rabby, rainbow, zerion].map(({ id, name, icon }) => ({
  id,
  name,
  icon,
}));
const PreviewList = {
  ...WalletList,
  init(props: WalletListProps) {
    const { model } = WalletList.init(props);
    return WalletList.update(
      model,
      { _tag: "ChangedState", state: { ...model.state, wallets } },
      props,
    );
  },
};

// No providers or nodes are needed to draw the disconnected state.
const Page = WalletUi.layer().pipe(
  Layer.provide(Connection.page({ wallets: Wallets.of([]), remember: false })),
  Layer.provide(Transport.chains([])),
);

export const preview = Effect.gen(function* () {
  const button = yield* HtmlServer.renderToHtml(WalletButton, {}, { static: true });
  const list = yield* HtmlServer.renderToHtml(PreviewList, {}, { static: true });
  return { button: button.html, list: list.html };
}).pipe(Effect.provide(Page));
