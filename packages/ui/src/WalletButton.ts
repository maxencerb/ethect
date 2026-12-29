import { Component } from "effect/ui";
import type { Connection } from "@ethect/core";
import {
  WalletButtonDef,
  WalletButtonEvents as Events,
  WalletButtonMessage as Message,
} from "./internal/button/def.ts";
import { walletButtonView } from "./internal/button/view.ts";
import { commands, Pick, Tell } from "./internal/commands.ts";
import { anyDevice, type Panel, start } from "./internal/data.ts";
import { onBalance, onDevice, onState } from "./internal/following.ts";
import { labelled } from "./internal/look/chain.ts";
import { nameOf, walletOf } from "./internal/look/wallets.ts";
import { askedOf, heldOf, hostOf, isRequest } from "./internal/reading.ts";
import { en } from "./internal/text/en.ts";
import { tell } from "./internal/text/say.ts";

export { WalletButtonEvents, WalletButtonProps } from "./internal/button/def.ts";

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
    const { language = en } = $.props;
    const { networks, wallets } = $.model.state;
    if (now === undefined) {
      return before === undefined
        ? $.model
        : $.evolve({ status: tell(language, "status.disconnected") }).emit(Events.Disconnected());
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
      const status = isSameWallet ? "" : tell(language, "status.connected", { wallet: name });
      return $.evolve({ status }).emit(Events.Connected({ wallet, accounts, chainId }));
    }
    if (before.chainId === chainId) return $.model;
    const network = labelled(language, networks, chainId).name;
    return $.evolve({ status: tell(language, "status.network", { network }) }).emit(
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

/**
 * The button that connects a wallet, and everything it opens: the list of wallets, then the account
 * and the networks, in a dialog or in the sheet of a phone. It also shows what waits in the wallet.
 */
export const WalletButton = WalletButtonDef.make({
  init: ($) => ({
    state: start($.props.initial),
    device: anyDevice,
    balance: null,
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
    ReadBalance: ($, { balance }) => $.evolve({ balance }),
    ClickedButton: ($) => {
      const { panel, state } = $.model;
      const { requests = true } = $.props;
      const { connection, quiet, waiting } = state;
      if (panel !== null) return $.model;
      if (isRequest(waiting)) {
        if (waiting.id === quiet) return $.run(Tell.make({ what: "remind" }));
        // nothing else on the page may have the button that opens it
        if (!requests && waiting.shows?._tag === "Window") {
          return $.run(Tell.make({ what: "openWindow" }));
        }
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
  subscriptions: ({ model: { state }, props: { show = [] } }) => [
    onDevice((device) => Message.ChangedDevice({ device })),
    onState((state) => Message.ChangedState({ state })),
    show.includes("balance") && onBalance(state, (balance) => Message.ReadBalance({ balance })),
  ],
  view: walletButtonView,
}).pipe(Component.provide(commands));
