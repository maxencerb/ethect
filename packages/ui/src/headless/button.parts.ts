import type { Told } from "../internal/service.ts";
import { Component, Mount, View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Drawer } from "effect/ui/kit";
import { type Panel } from "../internal/data.ts";
import { Place } from "../internal/following.ts";
import { balanceOf, shownOf } from "../internal/look/shown.ts";
import { nameOf, walletOf } from "../internal/look/wallets.ts";
import { avatarPart, orSays, press, ROOTS } from "../internal/parts.ts";
import { isKnown } from "../internal/reading.ts";
import type { Texts } from "../internal/text/language.ts";
import { nameText, textsOf } from "../internal/text/say.ts";
import { WalletButtonMessage as Message, type WalletButtonModel } from "./button.def.ts";
import type { WalletButtonProps } from "./button.def.ts";
import type { Query } from "effect/ui";
import type { GetBalance } from "../internal/balances.ts";

/** The name of the wallet that was asked for something, and did not answer. */
const waitedFor = ({
  connection,
  waiting,
  wallets,
}: (typeof WalletButtonModel.Type)["state"]): string | undefined => {
  const isFirst = connection._tag === "Connecting";
  if (!isFirst && (waiting === null || waiting.for === "Connect")) return undefined;
  return nameOf(walletOf(wallets, isFirst ? connection.wallet : waiting!.wallet));
};

const titles = {
  wallets: "selector.title",
  account: "account.title",
  networks: "network.title",
} as const;

/** What the button says of an account, or of the wallet that is asked for one. */
const wordsOf = (texts: Texts, account: ReturnType<typeof shownOf>, isAsked: boolean): string => {
  if (account === undefined) return texts[isAsked ? "button.connecting" : "button.connect"];
  return account.name === undefined ? account.short : nameText(texts, account.name);
};

/** A view for each panel that the button opens. A later version may have others, which are optional. */
export interface PanelViews<
  M,
  W extends View.Input<M, any>,
  A extends View.Input<M, any>,
  N extends View.Input<M, any>,
> {
  readonly wallets: (h: Html.H<M>) => W;
  readonly account: (h: Html.H<M>) => A;
  readonly networks: (h: Html.H<M>) => N;
}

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

/** What the parts are made from. */
type P = Component.PartsHelper<Message, WalletButtonProps, Html.Elements> & {
  readonly queries: { readonly balance: Query.Result<typeof GetBalance> };
};

/** The parts of `WalletButton`, and what it shows. */
export const walletButtonParts = (p: P, model: typeof WalletButtonModel.Type) => {
  const texts = textsOf(p.props.language);
  const { before, device, from, isByNetwork, opened, panel, state, status } = model;
  const account = shownOf(texts, state);
  const waitsFor = waitedFor(state);
  // the one that goes away is drawn until it is gone
  const shown = panel ?? before;
  const opens = (message: typeof Message.Type, isOpen: boolean, words: string) =>
    p.part("button", (b) =>
      b
        .attrs({
          type: "button",
          "aria-haspopup": "dialog",
          "aria-expanded": isOpen ? "true" : "false",
        })
        .on("click", () => message)
        .forward(orSays(words)),
    );
  const button = opens(
    Message.ClickedButton(),
    panel !== null,
    wordsOf(texts, account, waitsFor !== undefined),
  );
  const network = opens(
    Message.ClickedNetwork(),
    panel === "networks",
    nameText(texts, account?.network.name ?? ""),
  );
  return p.child(Drawer, {
    props: { open: panel !== null, modal: true, virtualKeyboard: true },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => Message.RequestedClose(),
      Settled: ({ open }) => (open ? undefined : Message.SettledPanel()),
      Snapped: () => undefined,
    },
    parts: ({ backdrop, finalFocus, popup, portal, viewport }) => {
      const named = p.part("div", (b) =>
        b.forward((node) =>
          node.elementAttrs["aria-labelledby"] !== undefined || shown === null
            ? node
            : node.attr("aria-label", texts[titles[shown]]),
        ),
      );
      return {
        /** The account that is shown. None: the button connects. */
        account,
        /** What it has, with the prop `balance`. */
        balance: p.props.balance === true ? balanceOf(texts, state, p.queries.balance) : undefined,
        /** The name of the wallet that was asked for something, and did not answer yet. */
        waitsFor,

        root: p.part(ROOTS, (b) =>
          b.onMount(Place({ what: "Button", open: panel }).pipe(Mount.map(told))),
        ),
        /**
         * Connects a wallet, or opens the account, whose name it says. The focus goes back to it as a panel
         * closes, but for one that the button of the network opened.
         */
        button: View.wrapPart(button, <B extends View.PartTarget<"button">>(element: B) =>
          isByNetwork ? button(element) : finalFocus(button(element)),
        ),
        /**
         * The picture of the account, or the landscape that is drawn from its address. With its address as
         * its key, that of one account is never shown for another: `h.img.key(account.address)`.
         */
        avatar: avatarPart(p, account),
        /** Opens the networks. */
        network: View.wrapPart(network, <B extends View.PartTarget<"button">>(element: B) =>
          isByNetwork ? finalFocus(network(element)) : network(element),
        ),
        /** What a screen reader is told, once it happened: "Connected to MetaMask". */
        status: p.part(["span", "div", "p"], (b) => b.attr("role", "status").children(status)),
        portal,
        backdrop,
        viewport,
        /** The dialog. It is called as its panel is, until it is given another name. */
        popup: View.wrapPart(popup, <B extends View.PartTarget<"div">>(element: B) =>
          popup(named(element)),
        ),
        /**
         * Draws the panel that is open, in a `<div>`: one of these, and a new one each time that a
         * panel opens. The button hears by itself what a panel says.
         */
        panels: <
          M,
          W extends View.Input<M, any>,
          A extends View.Input<M, any>,
          N extends View.Input<M, any>,
        >(
          h: Html.H<M>,
          views: PanelViews<M, W, A, N>,
        ) => shown !== null && h.div.key(String(opened)).children(views[shown](h)),
        close: press(p, Message.RequestedClose(), texts["nav.close"]),

        /** The panel to draw: the one that is open, or the one that goes away. */
        panel: shown as Panel | (string & {}) | null,
        /** One for each time that a panel opens: the key of what is drawn for it. */
        opened: String(opened),
        /** Which way the panel came from another one: on, or back. For a transition. */
        comes:
          panel === null || before === null
            ? undefined
            : from === null
              ? ("back" as const)
              : ("on" as const),
        canGoBack: from !== null,
        /** Whether the networks and the wallets are known: a server cannot know them. */
        isKnown: isKnown(state),
        hasNetworks: state.networks.length > 1,
        isNarrow: device.isNarrow,
      };
    },
  });
};
