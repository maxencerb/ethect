import type { Html } from "effect/ui/html";
import { Headless } from "@ethect/ui";
import { Account } from "./Account.ts";
import { Networks } from "./Networks.ts";
import { Wallets } from "./Wallets.ts";

export const MyWallet = <M>(h: Html.H<M>) =>
  Headless.WalletButton(h, {
    props: { balance: true },
    onEmit: () => undefined,
    view: (parts) =>
      parts
        .root(h.div.class("my-wallet"))
        .children(
          parts.button(h.button.class("main")),
          parts.status(h.span.class("spoken")),
          parts
            .portal(h.div.class("my-wallet"))
            ?.children(
              parts.backdrop(h.div.class("shade")),
              parts
                .popup(h.div.class("panel"))
                .children(
                  parts.panels(h, { wallets: Wallets, account: Account, networks: Networks }),
                  parts.close(h.button),
                ),
            ),
        ),
  });
