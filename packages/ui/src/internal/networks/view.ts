import type { Network } from "../data.ts";
import { accountOf } from "../look/account.ts";
import { Chain, ChainIcon, hasLeft, labelled } from "../look/chain.ts";
import { Head, Title } from "../look/head.ts";
import { Icon } from "../look/icons.ts";
import { Action, LinkAction, Panel, Quiet, Said, Step } from "../look/panel.ts";
import { nameOf, walletOf } from "../look/wallets.ts";
import { isRequest } from "../reading.ts";
import { say, textsOf } from "../text/say.ts";
import {
  WalletNetworksDef,
  WalletNetworksMessage as Message,
  type WalletNetworksModel,
} from "./def.ts";

type Model = typeof WalletNetworksModel.Type;

const networkRow = WalletNetworksDef.fragment((h, network: Network, isCurrent: boolean) => {
  const language = textsOf(h.props.language);
  return h.button
    .key(String(network.id))
    .class("ethect-row")
    .attrs({ type: "button", "aria-pressed": isCurrent ? "true" : "false" })
    .on("click", Message.ClickedNetwork({ chainId: network.id }))
    .children(
      ChainIcon(h, labelled(language, [network], network.id)),
      h.span.class("ethect-name").children(h.bdi(network.name)),
      network.isTest && h.span.class("ethect-test").children(language["network.test"]),
      isCurrent &&
        h.span
          .class("ethect-active")
          .children(h.span(language["network.current"]), Icon(h, "check")),
    );
});

const allNetworks = WalletNetworksDef.fragment((h, model: Model) => {
  const language = textsOf(h.props.language);
  const { networks } = model.state;
  const account = accountOf(model.state);
  return Step(h, "Networks", model.isBack ? "back" : undefined)
    .class("ethect-networks")
    .children(
      Head(h, language, {
        back: h.props.canGoBack === true && Message.ClickedBack(),
        close: h.props.canClose === true && Message.ClickedClose(),
        children: [Title(h, h.props, language["network.title"])],
      }),
      h.div.class("ethect-scroll").children(
        account !== undefined &&
          hasLeft(networks, account.chainId) &&
          h.p.class("ethect-netnote").children(language["network.unsupported"]),
        networks.map((network) => networkRow(h, network, network.id === account?.chainId)),
      ),
    );
});

/** The wallet is asked to go to a network, or it said why it does not. */
const oneNetwork = WalletNetworksDef.fragment((h, model: Model, chainId: number) => {
  const language = textsOf(h.props.language);
  const { moving, networks, waiting, wallets } = model.state;
  const failure = moving?.chainId === chainId ? (moving.failure?.reason ?? null) : null;
  const wallet = accountOf(model.state)?.wallet ?? walletOf(wallets, waiting?.wallet ?? "");
  const names = { wallet: nameOf(wallet) };
  // The change waits in the wallet, or the payment that has to be answered before it. What waits may be of
  // another wallet, which the app asks to connect.
  const isShown = (failure === null || failure === "pending") && isRequest(waiting);
  const shows = isShown ? waiting.shows : null;
  const isPhone = model.device.system !== "other";
  const open = say(h, language, "screen.open", names);
  return Step(h, `Network ${chainId}`, "on")
    .class("ethect-screen ethect-network-step")
    .children(
      Head(h, language, {
        back: Message.ClickedBack(),
        close: h.props.canClose === true && Message.ClickedClose(),
        children: [],
      }),
      h.div
        .class("ethect-center")
        .children(
          Said(h, [
            Title(h, h.props, Chain(h, labelled(language, networks, chainId))),
            h.p
              .class("ethect-description")
              .children(
                say(
                  h,
                  language,
                  shows?._tag === "Window"
                    ? "error.blocked"
                    : failure === "pending"
                      ? "error.pending"
                      : `network.${failure ?? "confirm"}`,
                  names,
                ),
              ),
            shows?._tag === "App" &&
              !isPhone &&
              h.p.class("ethect-hint").children(say(h, language, "request.phone", names)),
          ]),
          shows?._tag === "Window" && Action(h, Message.ClickedOpenWindow(), open),
          shows?._tag === "App" &&
            isPhone &&
            LinkAction(h, { href: shows.link, message: Message.FollowedLink() }, open),
          (failure === "refused" || failure === "unknown") &&
            Action(h, Message.ClickedAgain(), language["error.again"]),
          Quiet(h, Message.ClickedBack(), language["network.other"]),
        ),
    );
});

export const walletNetworksView = WalletNetworksDef.view((h, model) =>
  Panel(h, h.props).children(
    model.picked === null ? allNetworks(h, model) : oneNetwork(h, model, model.picked),
  ),
);
