import type { Html } from "effect/ui/html";
import { Headless } from "@ethect/ui";

export const Networks = <M>(h: Html.H<M>) =>
  Headless.WalletNetworks(h, {
    props: {},
    onEmit: () => undefined,
    view: ({ screen, ...parts }) =>
      parts
        .root(h.section)
        .children(
          parts.title(h.h2),
          parts.text(h.p),
          ...screen.networks.map((network) =>
            parts
              .network(h.button.key(`${network.id}`).class("row"), network)
              .children(parts.icon(h.img, network), h.span(network.name)),
          ),
          parts.action(h.button.class("main")),
          parts.back(h.button),
        ),
  });
