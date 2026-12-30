import { Command, Component, Subscription } from "effect/ui";
import {
  WalletAccountDef,
  WalletAccountEvents as Events,
  WalletAccountMessage as Message,
} from "./internal/account/def.ts";
import { walletAccountView } from "./internal/account/view.ts";
import { commands, Copy, focusIn, Tell } from "./internal/commands.ts";
import { start } from "./internal/data.ts";
import { after, onState } from "./internal/following.ts";
import { accountOf } from "./internal/look/account.ts";
import { isKnown } from "./internal/reading.ts";

export { WalletAccountEvents, WalletAccountProps } from "./internal/account/def.ts";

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
        return isKnown(before) ? $next : $next.run(...focusIn($.props));
      }
      if (had === undefined && isKnown(before)) return $.evolve({ state });
      const isInDialog = had !== undefined && $.props.titleId !== undefined;
      return $.evolve({ state, left: isInDialog ? before : null, isCopied: false }).emit(
        Events.Disconnected(),
      );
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
    ClickedNetwork: ($) => $.emit(Events.RequestedNetworks()),
    ClickedSwitchWallet: ($) => $.emit(Events.RequestedWallets()),
    ClickedDisconnect: ($) => $.run(Tell.make({ what: "disconnect" })),
    ClickedClose: ($) => $.emit(Events.RequestedClose()),
    ClickedBack: ($) => $.emit(Events.RequestedBack()),
  },
  subscriptions: ({ model: { isCopied, left } }) => [
    onState((state) => Message.ChangedState({ state })),
    isCopied && Subscription.make("copied", after("2 seconds", Message.PassedCopied())),
    left !== null && Subscription.make("left", after("1 second", Message.PassedLeft())),
  ],
  view: walletAccountView,
}).pipe(Component.provide(commands));
