/**
 * The three layers of a page in a browser, one over the other: what is installed, which one is
 * connected, and what signs. The line between two rows says what takes you from one to the
 * next.
 */
import type { Html } from "effect/ui/html";

import { Frame, node, note, title, value, wire } from "./shapes.ts";

const layer = <M>(h: Html.H<M>, name: string, holds: string, example: string, tone?: string) =>
  h.div
    .class("ethect-tl-layer")
    .children(node(h, name, tone), h.div.children(title(h, holds), value(h, example)));

const step = <M>(h: Html.H<M>, text: string) =>
  h.div.class("ethect-tl-step").children(wire(h, "is-down"), note(h, text));

export const ThreeLayers = <M>(h: Html.H<M>) =>
  Frame(
    h,
    "ThreeLayers",
    h.div
      .class("ethect-tl")
      .children(
        layer(
          h,
          "Wallets",
          "what is installed",
          '[{ id: "io.metamask", name: "MetaMask", icon, provider }, …]',
        ),
        step(h, "the user clicks one"),
        layer(
          h,
          "Connection",
          "which one is connected",
          '{ status: "connected", wallet: "io.metamask", accounts, chainId }',
        ),
        step(h, "every signature goes there"),
        h.div
          .class("ethect-tl-layer")
          .children(
            node(h, "Signer.connected", "ethect-dg-is-wallet"),
            h.div.children(
              title(h, "what signs"),
              h.p
                .class("ethect-dg-note")
                .children("Tx.send and Signer.signMessage use that wallet"),
            ),
          ),
      ),
  );
