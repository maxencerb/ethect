import { Command, Component, Subscription } from "effect/ui";
import { Copy, focusTitle, Tell } from "../internal/commands.ts";
import { start } from "../internal/data.ts";
import { after, onState } from "../internal/following.ts";
import { accountOf } from "../internal/look/account.ts";
import { isInDialog, Panels, PanelsMessage } from "../internal/panels.ts";
import { isKnown } from "../internal/reading.ts";
import {
  WalletAccountDef,
  WalletAccountEvents as Events,
  WalletAccountMessage as Message,
} from "./account.def.ts";
import { walletAccountParts } from "./account.parts.ts";

export { WalletAccountEvents, WalletAccountProps } from "./account.def.ts";

/** Tells the button around it, where there is one, what to do with the panel. */
const tellButton = (message: typeof PanelsMessage.Type) =>
  WalletAccountDef.update(($) =>
    $.reads.button === undefined ? $.model : $.send(Panels, message),
  );

/**
 * The account that is connected: its name, its address to copy, its network, its balance, its wallet
 * and what that can do, with the ways to change each and to leave.
 */
export const WalletAccount = WalletAccountDef.make({
  init: () => ({ state: start(), left: null, isCopied: false }),
  update: {
    ChangedState: ($, { state }) => {
      const { state: before } = $.model;
      const had = accountOf(before);
      const has = accountOf(state);
      if (has !== undefined) {
        // the address of another account is not the one that was copied
        const isSame = has.address === had?.address;
        const $next = $.evolve({ state, left: null, isCopied: (isCopied) => isCopied && isSame });
        // its title is drawn with the account, and not before
        if (had !== undefined && !isSame) return $next.run(Command.interrupt(Copy));
        return isKnown(before) ? $next : $next.run(...(isInDialog($) ? [focusTitle] : []));
      }
      if (had === undefined && isKnown(before)) return $.evolve({ state });
      const left = had !== undefined && isInDialog($) ? before : null;
      return $.combine(
        ($) => $.evolve({ state, left, isCopied: false }).run(Command.interrupt(Copy)),
        tellButton(PanelsMessage.RequestedClose()),
      ).emit(Events.Disconnected());
    },
    ClickedCopyAddress: ($) => {
      const account = accountOf($.model.state);
      // people pay to what they copy: the page alone says that an address of the last visit is theirs
      return account === undefined || account.isUnsure
        ? $.model
        : $.evolve({ isCopied: false }).run(
            Command.map(Copy.make({ text: account.address }), (isCopied) =>
              isCopied ? Message.CopiedAddress() : Component.noop,
            ),
          );
    },
    CopiedAddress: ($) => $.evolve({ isCopied: true }),
    PassedCopied: ($) => $.evolve({ isCopied: false }),
    PassedLeft: ($) => $.evolve({ left: null }),
    ClickedNetwork: ($) =>
      $.combine(tellButton(PanelsMessage.RequestedPanel({ panel: "networks" }))).emit(
        Events.RequestedNetworks(),
      ),
    ClickedSwitchWallet: ($) =>
      $.combine(tellButton(PanelsMessage.RequestedPanel({ panel: "wallets" }))).emit(
        Events.RequestedWallets(),
      ),
    ClickedClose: ($) =>
      $.combine(tellButton(PanelsMessage.RequestedClose())).emit(Events.RequestedClose()),
    ClickedBack: ($) =>
      $.combine(tellButton(PanelsMessage.RequestedBack())).emit(Events.RequestedBack()),
    ClickedDisconnect: ($) => $.run(Tell.make({ what: "disconnect" })),
  },
  subscriptions: ({ model: { isCopied, left } }) => [
    onState((state) => Message.ChangedState({ state })),
    isCopied && Subscription.make("copied", after("2 seconds", Message.PassedCopied())),
    left !== null && Subscription.make("left", after("1 second", Message.PassedLeft())),
  ],
  parts: walletAccountParts,
});
