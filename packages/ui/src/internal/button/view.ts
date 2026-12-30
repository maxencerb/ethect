import { Struct } from "effect";
import { Component, Mount } from "effect/ui";
import { Drawer } from "effect/ui/kit";
import { WalletAccount } from "../../WalletAccount.ts";
import { WalletList } from "../../WalletList.ts";
import { WalletNetworks } from "../../WalletNetworks.ts";
import { WalletRequest } from "../../WalletRequest.ts";
import { weiOf } from "../balances.ts";
import type { Panel } from "../data.ts";
import { Place } from "../following.ts";
import { type Account, accountOf, Avatar } from "../look/account.ts";
import { Chain, ChainIcon, hasLeft, labelled, Unsupported } from "../look/chain.ts";
import { Icon } from "../look/icons.ts";
import { Step } from "../look/panel.ts";
import { part } from "../look/part.ts";
import { nameOf, walletOf } from "../look/wallets.ts";
import { isKnown } from "../reading.ts";
import type { Told } from "../service.ts";
import { amount, inShort } from "../text/numbers.ts";
import { tell, textsOf } from "../text/say.ts";
import { WalletButtonDef, WalletButtonMessage as Message, type WalletButtonModel } from "./def.ts";

type Model = typeof WalletButtonModel.Type;

// --- the buttons ---------------------------------------------------------------------

/**
 * The end of a button: the arrow of what opens, or the mark that takes its place. They are as wide as
 * each other, so that the header around the button does not move.
 */
const End = WalletButtonDef.fragment((h, isWaiting: boolean, isElsewhere: boolean) =>
  isWaiting
    ? h.span.class("ethect-waits").children()
    : isElsewhere
      ? Unsupported(h, textsOf(h.props.language)["network.unsupported"])
      : Icon(h, "down"),
);

/** The name of the wallet that was asked for something, and did not answer. */
const waitedFor = ({ connection, waiting, wallets }: Model["state"]): string | undefined => {
  const isFirst = connection._tag === "Connecting";
  if (!isFirst && (waiting === null || waiting.for === "Connect")) return undefined;
  return nameOf(walletOf(wallets, isFirst ? connection.wallet : waiting!.wallet));
};

/** On what is of the last visit: the wallet has not said yet that it is still so. */
const isUnsure = ({ connection }: Model["state"]) =>
  connection._tag === "Reconnecting" ? "" : undefined;

/** The account, as `show` says. */
const shownOf = WalletButtonDef.fragment((h, { state }: Model, account: Account) => {
  const { show = ["avatar", "name"] } = h.props;
  const language = textsOf(h.props.language);
  const { address, chainId, profile } = account;
  const network = state.networks.find((network) => network.id === chainId);
  const wei = weiOf(h.queries.balance);
  const amounts =
    show.includes("balance") &&
    network !== undefined &&
    (wei === undefined
      ? h.span.class("ethect-coming").children()
      : wei !== null && h.bdi.attr("dir", "ltr").children(amount(language, wei, network)));
  const Divider = h.span.class("ethect-divider").children();
  const isNamed = show.includes("avatar") || show.includes("name");
  return [
    show.includes("network") && Chain(h, labelled(language, state.networks, chainId)),
    show.includes("network") && amounts !== false && Divider,
    amounts,
    (show.includes("network") || amounts !== false) && isNamed && Divider,
    show.includes("avatar") && Avatar(h, account),
    show.includes("name") &&
      (profile?.name === undefined
        ? h.bdi.class("ethect-name").attr("dir", "ltr").children(inShort(address))
        : h.bdi.class("ethect-name").children(profile.name)),
  ];
});

const accountButton = WalletButtonDef.fragment((h, model: Model, hasNetworkButton: boolean) => {
  const { show = ["avatar", "name"] } = h.props;
  const language = textsOf(h.props.language);
  const { state } = model;
  const account = accountOf(state);
  const asked = waitedFor(state);
  const base = h.button
    .key("account")
    .class("ethect-trigger")
    .attrs({
      type: "button",
      "aria-haspopup": "dialog",
      "aria-expanded": model.panel === null ? "false" : "true",
    })
    .on("click", Message.ClickedButton());
  if (account === undefined) {
    return base
      .attr("data-state", "connect")
      .children(
        asked === undefined ? Icon(h, "wallet") : h.span.class("ethect-waits").children(),
        h.span(language[asked === undefined ? "button.connect" : "button.connecting"]),
      );
  }
  const words = [
    // Nothing else in the button says what it is.
    !show.includes("name") && language["button.account"],
    isUnsure(state) !== undefined && language["button.checking"],
    asked !== undefined && tell(language, "button.waiting", { wallet: asked }),
  ].filter((words) => words !== false);
  return base
    .attrs({
      "data-state": "account",
      "data-unsure": isUnsure(state),
      "data-alone": show.length === 1 && show[0] === "avatar" ? "" : undefined,
    })
    .children(
      shownOf(h, model, account),
      words.length > 0 && h.span.class("ethect-sr").children(words.join(". ")),
      End(h, asked !== undefined, !hasNetworkButton && hasLeft(state.networks, account.chainId)),
    );
});

const networkButton = WalletButtonDef.fragment((h, { panel, state }: Model, chainId: number) => {
  const { networkButton = "icon" } = h.props;
  const language = textsOf(h.props.language);
  const network = labelled(language, state.networks, chainId);
  const isAlone = networkButton === "icon";
  return h.button
    .key("network")
    .class("ethect-trigger")
    .attrs({
      type: "button",
      // An icon is not enough for everybody: a mouse that rests on it is told the name.
      title: isAlone ? network.name : undefined,
      "data-state": "chain",
      "data-alone": isAlone ? "" : undefined,
      "data-unsure": isUnsure(state),
      "aria-haspopup": "dialog",
      "aria-expanded": panel === "networks" ? "true" : "false",
    })
    .on("click", Message.ClickedNetwork())
    .children(
      isAlone ? ChainIcon(h, network) : Chain(h, network),
      h.span.class("ethect-sr").children(isAlone && `${network.name}. `, language["network.title"]),
      End(h, false, hasLeft(state.networks, chainId)),
    );
});

// --- what they open ------------------------------------------------------------------

const shownPanel = WalletButtonDef.fragment(
  (h, panel: Panel, { from, opened }: Model, titleId: string) => {
    const key = String(opened);
    const props = {
      ...Struct.pick(h.props, ["language", "mascot"]),
      titleId,
      canClose: true,
      canGoBack: from !== null,
    };
    const close = () => Message.RequestedClose();
    const back = () => Message.RequestedBack();
    switch (panel) {
      case "wallets":
        return WalletList(h, {
          key,
          props,
          onEmit: { Connected: close, RequestedClose: close, RequestedBack: back },
        });
      case "account":
        return WalletAccount(h, {
          key,
          props,
          onEmit: {
            RequestedWallets: () => Message.RequestedPanel({ panel: "wallets" }),
            RequestedNetworks: () => Message.RequestedPanel({ panel: "networks" }),
            Disconnected: close,
            RequestedClose: close,
            RequestedBack: back,
          },
        });
      case "networks":
        return WalletNetworks(h, {
          key,
          props,
          onEmit: {
            Switched: from === null ? close : back,
            RequestedClose: close,
            RequestedBack: back,
          },
        });
    }
  },
);

const told = (told: Told) => {
  switch (told._tag) {
    case "Open":
      return Message.RequestedOpen({ panel: told.panel });
    case "Close":
      return Message.RequestedClose();
    case "Leads":
      return Component.noop;
  }
};

export const walletButtonView = WalletButtonDef.view((h, model) => {
  const { networkButton: wanted, requests = true, show, size } = h.props;
  const { before, device, from, opened, panel, state, status } = model;
  const { networks } = state;
  const account = accountOf(state);
  const hasNetworkButton =
    wanted !== false &&
    account !== undefined &&
    (isKnown(state)
      ? networks.length > 1 || hasLeft(networks, account.chainId)
      : wanted !== undefined);
  const shown = panel ?? before;
  const titleId = h.id("title");
  const sheet = device.isNarrow ? "" : undefined;
  return Drawer(h, {
    props: { open: panel !== null, modal: true, virtualKeyboard: true },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => Message.RequestedClose(),
      Settled: ({ open }) => (open ? undefined : Message.SettledPanel()),
      Snapped: () => undefined,
    },
    view: (drawer) => {
      // The focus goes back to the button that opened the panel.
      const isFromNetwork = shown === "networks" && from === null && hasNetworkButton;
      const forAccount = accountButton(h, model, hasNetworkButton);
      const forNetwork = hasNetworkButton && networkButton(h, model, account.chainId);
      return h.div
        .class("ethect-part ethect-button")
        .attrs({ ...part(h.props), "data-size": size === "small" ? "small" : undefined })
        .onMount(Place({ what: "Button", open: panel }).pipe(Mount.map(told)))
        .children(
          show?.length !== 0 && [
            forNetwork && isFromNetwork ? drawer.finalFocus(forNetwork) : forNetwork,
            isFromNetwork ? forAccount : drawer.finalFocus(forAccount),
          ],
          h.span.class("ethect-sr").attr("role", "status").children(status),
          drawer.portal(h.div.class("ethect-portal"))?.children(
            drawer.backdrop(h.div.class("ethect-backdrop")),
            drawer.viewport(h.div.class("ethect-viewport").attr("data-sheet", sheet)).children(
              drawer
                .popup(
                  h.div.class("ethect-popup").attrs({
                    "aria-labelledby": titleId,
                    "data-sheet": sheet,
                    // A dialog in the middle of a screen is not swiped away.
                    "data-swipe-ignore": device.isNarrow ? undefined : "",
                  }),
                )
                .children(
                  shown !== null &&
                    Step(
                      h,
                      String(opened),
                      panel === null || before === null ? undefined : from === null ? "back" : "on",
                    ).children(shownPanel(h, shown, model, titleId)),
                ),
            ),
          ),
          requests && WalletRequest(h, { props: Struct.pick(h.props, ["language"]) }),
        );
    },
  });
});
