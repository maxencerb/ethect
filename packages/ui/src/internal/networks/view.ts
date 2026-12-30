import { Schema } from "effect";
import type { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { WalletNetworksEvents as Events } from "../../headless/networks.def.ts";
import type { WalletNetworks as Headless } from "../../headless/WalletNetworks.ts";
import { Chain, ChainIcon } from "../look/chain.ts";
import { Head, Title } from "../look/head.ts";
import { Icon } from "../look/icons.ts";
import { Panel, Said, Step } from "../look/panel.ts";
import { insideOf } from "../look/part.ts";
import type { ShownNetwork } from "../look/shown.ts";
import { ToDo } from "../look/todo.ts";
import { type Look, look, type Placed, placed } from "../props.ts";
import { said, textsOf } from "../text/say.ts";

/** What `WalletNetworks` is given. All of it can be left out. */
export interface WalletNetworksProps extends Look, Placed {}
export const WalletNetworksProps: Schema.Codec<WalletNetworksProps> = Schema.Struct({
  ...look,
  ...placed,
});

const Def = Html.component({
  name: "WalletNetworks",
  props: WalletNetworksProps,
  model: Schema.Null,
  message: Events,
  events: Events,
});
type Parts = Component.Headless.Parts<typeof Headless>;

const networkRow = Def.fragment((h, parts: Parts, network: ShownNetwork) => {
  const texts = textsOf(h.props.language);
  return parts
    .network(h.button.key(String(network.id)).class("ethect-row"), network)
    .children(
      ChainIcon(h, network),
      h.span.class("ethect-name").children(h.bdi(network.name)),
      network.isTest && h.span.class("ethect-test").children(texts["network.test"]),
      network.isCurrent &&
        h.span.class("ethect-active").children(h.span(texts["network.current"]), Icon(h, "check")),
    );
});

const allNetworks = Def.fragment((h, parts: Parts) => {
  const { networks, text, title } = parts.screen;
  return Step(h, "Networks", parts.comes === "back" ? "back" : undefined)
    .class("ethect-networks")
    .children(
      Head(h, textsOf(h.props.language), {
        back: parts.back,
        close: h.props.canClose === true && parts.close,
        children: [Title(h, h.props, parts.title, title)],
      }),
      h.div.class("ethect-scroll").children(
        text !== undefined && h.p.class("ethect-netnote").children(text),
        networks.map((network) => networkRow(h, parts, network)),
      ),
    );
});

/** The wallet is asked to go to a network, or it said why it does not. */
const oneNetwork = Def.fragment((h, parts: Parts) => {
  const texts = textsOf(h.props.language);
  const { screen } = parts;
  const { hint, network, text, title } = screen;
  return Step(h, `Network ${network?.id}`, "on")
    .class("ethect-screen ethect-network-step")
    .children(
      Head(h, texts, {
        back: parts.back,
        close: h.props.canClose === true && parts.close,
        children: [],
      }),
      h.div
        .class("ethect-center")
        .children(
          Said(h, [
            Title(h, h.props, parts.title, network ? Chain(h, network) : said(h, title)),
            text !== undefined && h.p.class("ethect-description").children(said(h, text)),
            hint !== undefined && h.p.class("ethect-hint").children(said(h, hint)),
          ]),
          ToDo(h, parts.action, screen),
          parts
            .back(h.button.key("other").class("ethect-link"))
            ?.children(h.span(texts["network.other"])),
        ),
    );
});

/** The look of `WalletNetworks`, over what it does. */
export const walletNetworksOver = (Does: typeof Headless) =>
  Def.make({
    init: () => null,
    update: ($, event) => $.emit(event),
    view: (h) =>
      Does(h, {
        props: insideOf(h.props),
        onEmit: (event) => event,
        view: (parts) =>
          parts
            .root(Panel(h, h.props))
            .children(
              parts.screen._tag === "Networks" ? allNetworks(h, parts) : oneNetwork(h, parts),
            ),
      }),
  });
