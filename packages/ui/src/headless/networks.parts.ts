import { OrElse } from "../internal/look/picture.ts";
import type { Asks } from "../internal/look/screen.ts";
import type { ShownNetwork } from "../internal/look/shown.ts";
import { allNetworks, oneNetwork } from "../internal/networks/screen.ts";
import { canGoBack } from "../internal/panels.ts";
import { only, press, ROOTS, textPart, titlePart, PICTURE } from "../internal/parts.ts";
import { textsOf } from "../internal/text/say.ts";
import { WalletNetworksMessage as Message } from "./networks.def.ts";
import type { WalletNetworksProps } from "./networks.def.ts";
import type { WalletNetworksModel } from "./networks.def.ts";
import type { Html } from "effect/ui/html";
import type { Component } from "effect/ui";
import type { Within } from "../internal/panels.ts";

/** What the parts are made from. */
type P = Component.PartsHelper<Message, WalletNetworksProps, Html.Elements> & Within;

/** The parts of `WalletNetworks`, and what it shows. */
export const walletNetworksParts = (
  p: P,
  { device, isBack, picked, state }: typeof WalletNetworksModel.Type,
) => {
  const texts = textsOf(p.props.language);
  const screen =
    picked === null ? allNetworks(texts, state) : oneNetwork(texts, device, state, picked);
  const action = screen.action as Asks | undefined;
  return {
    /** What there is to show: its words, the networks to pick from, what it asks for. */
    screen,

    root: p.part(ROOTS, (b) => b),
    /** It takes the focus each time the screen changes. */
    title: titlePart(p, screen.title),
    /** A screen reader says it as it changes. */
    text: textPart(p, screen.text),
    /** The one thing that the screen asks for: to open the wallet, to try again. */
    action: only(
      action !== undefined,
      press(
        p,
        action?.does === "again" ? Message.ClickedAgain() : Message.ClickedOpenWallet(),
        action?.text ?? "",
      ),
    ),
    /** A network to go to: `h.button.key(String(network.id))`. It says which one the wallet is on. */
    network: p.part("button", (b, { id, isCurrent }: Pick<ShownNetwork, "id" | "isCurrent">) =>
      b
        .attrs({ type: "button", "aria-pressed": isCurrent ? "true" : "false" })
        .on("click", Message.ClickedNetwork({ chainId: id })),
    ),
    /** The icon of a network, or the first letter of its name. */
    icon: p.part(
      "img",
      (b, { instead, icon: src = instead }: Pick<ShownNetwork, "icon" | "instead">) =>
        b.attrs({ ...PICTURE, src }).onMount(OrElse({ src, instead })),
    ),
    /** To what was there before. On the first screen, to the panel that opened this one. */
    back: only(picked !== null || canGoBack(p), press(p, Message.ClickedBack(), texts["nav.back"])),
    close: press(p, Message.ClickedClose(), texts["nav.close"]),

    /** Which way the screen came: on, or back. For a transition. */
    comes: isBack ? ("back" as const) : ("on" as const),
  };
};
