import type { Html } from "effect/ui/html";
import { Headless } from "@ethect/ui";

export const Waiting = <M>(h: Html.H<M>) =>
  Headless.WalletRequest(h, {
    props: {},
    onEmit: () => undefined,
    view: ({ request, ...parts }) =>
      parts
        .status(parts.root(h.div.class("my-wallet waiting")))
        .children(
          request && [
            parts.title(h.p),
            parts.text(h.p),
            parts.action(h.button.class("main")),
            parts.close(h.button),
          ],
        ),
  });
