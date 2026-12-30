import { Component, Mount, View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Drawer } from "effect/ui/kit";
import type { Connection } from "@ethect/core";
import { Pick, Tell } from "../internal/commands.ts";
import { anyDevice, type Panel, start } from "../internal/data.ts";
import { onDevice, onState, Place } from "../internal/following.ts";
import { labelled } from "../internal/look/chain.ts";
import { balanceOf, shownOf } from "../internal/look/shown.ts";
import { nameOf, walletOf } from "../internal/look/wallets.ts";
import { orSays, press, ROOTS } from "../internal/parts.ts";
import { askedOf, heldOf, hostOf, isKnown, isRequest, opensHere } from "../internal/reading.ts";
import type { Told } from "../internal/service.ts";
import type { Texts } from "../internal/text/language.ts";
import { nameText, tell, textsOf } from "../internal/text/say.ts";
import {
  WalletButtonDef,
  WalletButtonEvents as Events,
  WalletButtonMessage as Message,
  type WalletButtonModel,
} from "./button.def.ts";

export { WalletButtonEvents, WalletButtonProps } from "./button.def.ts";

// --- the panels ------------------------------------------------------------------------------

/**
 * Shows a panel in place of the one that is there, or none. `from` is the one that its arrow goes back
 * to. Leaving the list gives up a code, and leaving the networks forgets why the wallet did not go.
 */
const show = (panel: Panel | null, from: Panel | null = null) =>
  WalletButtonDef.update(($) => {
    const { panel: before } = $.model;
    if (panel === before) return $.model;
    const $next =
      panel === null
        ? // the one that closes is drawn until it is gone, as it is
          $.evolve({ panel, before })
        : $.evolve({ panel, before, from, opened: (opened) => opened + 1 });
    if (before === "wallets") return $next.run(Tell.make({ what: "leave" }));
    return before === "networks" ? $next.run(Tell.make({ what: "settle" })) : $next;
  });

// --- the account --------------------------------------------------------------------------------

type Held = Connection.Connected | Connection.Reconnecting | undefined;

/** Tells the page, and a screen reader, what became of the account. */
const report = (before: Held, now: Held) =>
  WalletButtonDef.update(($) => {
    const texts = textsOf($.props.language);
    const { networks, wallets } = $.model.state;
    if (now === undefined) {
      return before === undefined
        ? $.model
        : $.evolve({ status: tell(texts, "status.disconnected") }).emit(Events.Disconnected());
    }
    if (now._tag === "Reconnecting") return $.model;
    const { accounts, chainId, wallet } = now;
    const isSameWallet = before?.wallet === wallet;
    const isSame =
      isSameWallet &&
      before._tag === "Connected" &&
      before.accounts.length === accounts.length &&
      before.accounts.every((account, at) => account === accounts[at]);
    if (!isSame) {
      const name = nameOf(walletOf(wallets, wallet));
      // the wallet of the last visit is back: nobody did anything
      const status = isSameWallet ? "" : tell(texts, "status.connected", { wallet: name });
      return $.evolve({ status }).emit(Events.Connected({ wallet, accounts, chainId }));
    }
    if (before.chainId === chainId) return $.model;
    const network = labelled(texts, networks, chainId).name;
    return $.evolve({ status: tell(texts, "status.network", { network }) }).emit(
      Events.SwitchedNetwork({ chainId }),
    );
  });

/** Closes the panel that has nothing to show any more. */
const settle = (before: Held, now: Held) =>
  WalletButtonDef.update(($) => {
    const { from, panel } = $.model;
    if (panel === "wallets") {
      // opened for want of an account, which came by itself
      const isOver = from === null && before?._tag !== "Connected" && now?._tag === "Connected";
      if (isOver) return $.combine(show(null));
      // there is no account to go back to
      return now === undefined && from !== null ? $.evolve({ from: null, before: null }) : $.model;
    }
    return panel !== null && before !== undefined && now === undefined
      ? $.combine(show(null))
      : $.model;
  });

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

/**
 * The button that connects a wallet and the panels it opens, with no look: which one a press opens, when
 * it closes, what a program asks for, and where the focus goes.
 *
 * What waits in the wallet is for `WalletRequest`, beside it. With none, `waitsFor` says whose answer is
 * missing, and a press on the button opens the window that a browser refused, or the app of a phone.
 */
export const WalletButton = WalletButtonDef.make({
  init: ($) => ({
    state: start($.props.initial),
    device: anyDevice,
    panel: null,
    before: null,
    from: null,
    opened: 0,
    status: "",
  }),
  update: {
    ChangedState: ($, { state }) => {
      const before = heldOf($.model.state.connection);
      const now = heldOf(state.connection);
      return $.combine(($) => $.evolve({ state }), report(before, now), settle(before, now));
    },
    ChangedDevice: ($, { device }) => $.evolve({ device }),
    ClickedButton: ($) => {
      const { device, panel, state } = $.model;
      const { connection, quiet, waiting } = state;
      if (panel !== null) return $.model;
      if (isRequest(waiting)) {
        if (waiting.id === quiet) return $.run(Tell.make({ what: "remind" }));
        // nothing else on the page may have a button that opens it
        if (opensHere(waiting, device.system)) return $.run(Tell.make({ what: "openWallet" }));
      }
      if (heldOf(connection) !== undefined) return $.combine(show("account"));
      const host = hostOf(state);
      if (host === undefined) return $.combine(show("wallets"));
      return askedOf(state) === undefined ? $.run(Pick.make({ wallet: host.id })) : $.model;
    },
    ClickedNetwork: ($) => ($.model.panel === null ? $.combine(show("networks")) : $.model),
    RequestedOpen: ($, { panel }) => $.combine(show(panel)),
    RequestedClose: ($) => $.combine(show(null)),
    RequestedPanel: ($, { panel }) => $.combine(show(panel, $.model.panel)),
    RequestedBack: ($) => $.combine(show($.model.from)),
    SettledPanel: ($) =>
      $.model.panel === null ? $.evolve({ before: null, from: null }) : $.model,
  },
  subscriptions: () => [
    onDevice((device) => Message.ChangedDevice({ device })),
    onState((state) => Message.ChangedState({ state })),
  ],
  parts: (p, model) => {
    const texts = textsOf(p.props.language);
    const { before, device, from, opened, panel, state, status } = model;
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
        // the focus goes back to the button that opened the panel
        const isFromNetwork = shown === "networks" && from === null;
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
          balance:
            p.props.balance === true ? balanceOf(texts, state, p.queries.balance) : undefined,
          /** The name of the wallet that was asked for something, and did not answer yet. */
          waitsFor,

          root: p.part(ROOTS, (b) =>
            b.onMount(Place({ what: "Button", open: panel }).pipe(Mount.map(told))),
          ),
          /** Connects a wallet, or opens the account, whose name it says. */
          button: View.wrapPart(button, <B extends View.PartTarget<"button">>(element: B) =>
            isFromNetwork ? button(element) : finalFocus(button(element)),
          ),
          /** Opens the networks. */
          network: View.wrapPart(network, <B extends View.PartTarget<"button">>(element: B) =>
            isFromNetwork ? finalFocus(network(element)) : network(element),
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
  },
});
