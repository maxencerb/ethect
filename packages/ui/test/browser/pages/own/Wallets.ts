import type { Html } from "effect/ui/html";
import { Headless } from "@ethect/ui";

const Code = <M>(h: Html.H<M>, code: Headless.WalletCodeProps) =>
  Headless.WalletCode(h, {
    props: code,
    view: (parts) => parts.picture(h.img),
  });

export const Wallets = <M>(h: Html.H<M>) =>
  Headless.WalletList(h, {
    props: {},
    onEmit: () => undefined,
    view: ({ screen, ...parts }) =>
      parts
        .root(h.section)
        .children(
          parts.title(h.h2),
          parts.search(h.input),
          parts.text(h.p),
          ...screen.wallets.map((wallet) =>
            parts
              .wallet(h.button.key(wallet.id).class("row"), wallet)
              .children(parts.icon(h.img, wallet), h.bdi(wallet.name), h.small(wallet.tag?.text)),
          ),
          screen.code &&
            h.div
              .class("code")
              .children(Code(h, screen.code), screen.wallet && parts.icon(h.img, screen.wallet)),
          parts.action(h.button.class("main")),
          parts.copy(h.button),
          ...screen.offers.map((wallet) => parts.store(h.a.key(wallet.id), wallet)),
          parts.all(h.button),
          parts.none(h.button),
          parts.back(h.button),
        ),
  });
