import type { Html } from "effect/ui/html";
import { Headless } from "@ethect/ui";

export const Account = <M>(h: Html.H<M>) =>
  Headless.WalletAccount(h, {
    props: {},
    onEmit: () => undefined,
    view: (parts) =>
      parts
        .root(h.section)
        .children(
          parts.title(h.h2),
          parts.avatar(h.img),
          parts.name(h.p),
          h.p(parts.balance?.text),
          parts.copy(h.button),
          parts.networks(h.button),
          parts.explorer(h.a),
          parts.wallets(h.button),
          parts.disconnect(h.button),
          parts.back(h.button),
        ),
  });
