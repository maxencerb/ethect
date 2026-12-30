import { focusTitle, Move, Tell } from "../internal/commands.ts";
import { anyDevice, start, type State } from "../internal/data.ts";
import { onDevice, onState } from "../internal/following.ts";
import { isInDialog, Panels, PanelsMessage } from "../internal/panels.ts";
import { hasNewLink, heldOf, isKnown, isRequest } from "../internal/reading.ts";
import {
  WalletNetworksDef,
  WalletNetworksEvents as Events,
  WalletNetworksMessage as Message,
} from "./networks.def.ts";
import { walletNetworksParts } from "./networks.parts.ts";

export { WalletNetworksEvents, WalletNetworksProps } from "./networks.def.ts";

/** Tells the button around it, where there is one, what to do with the panel. */
const tellButton = (message: typeof PanelsMessage.Type) =>
  WalletNetworksDef.update(($) =>
    $.reads.button === undefined ? $.model : $.send(Panels, message),
  );

/** The wallet is there: the panel goes back to the one that opened it, or closes. */
const isOver = WalletNetworksDef.update(($) =>
  $.combine(
    tellButton(
      $.reads.button?.canGoBack === true
        ? PanelsMessage.RequestedBack()
        : PanelsMessage.RequestedClose(),
    ),
  ),
);

/** The panel opens: on the network that the wallet is asked to go to, if there is one. */
const opened = ({ moving }: State) =>
  WalletNetworksDef.update(($) => {
    if (moving === null) return $.model;
    // why it did not go is said as it happens, and not the next time the panel opens
    return moving.failure === null
      ? $.evolve({ picked: moving.chainId })
      : $.run(Tell.make({ what: "settle" }));
  });

/** What a change says of the network whose screen is shown. */
const answered = (before: State) =>
  WalletNetworksDef.update(($) => {
    const { device, picked, state } = $.model;
    const chainId = heldOf(state.connection)?.chainId;
    // nobody is connected any more: a dialog closes, and keeps the screen until it is gone
    if (picked === null || (chainId === undefined && isInDialog($))) return $.model;
    if (chainId === picked && heldOf(before.connection)?.chainId !== picked) {
      return $.combine(
        ($) => (isInDialog($) ? $.model : $.evolve({ picked: null, isBack: true })),
        isOver,
      ).emit(Events.Switched({ chainId }));
    }
    // it was given up, or another one took its place
    if (before.moving?.chainId === picked && state.moving?.chainId !== picked) {
      return $.evolve({ picked: null, isBack: true }).run(focusTitle);
    }
    return device.system !== "other" && isRequest(state.waiting) && hasNewLink(before, state)
      ? $.run(Tell.make({ what: "openApp" }))
      : $.model;
  });

/**
 * The networks of the app, which are the chains its transport was given, and the one the wallet is on.
 * A press asks the wallet to go there.
 */
export const WalletNetworks = WalletNetworksDef.make({
  init: ($) => $.set({ state: start(), device: anyDevice, picked: null, isBack: false }),
  update: {
    ChangedState: ($, { state }) => {
      const { state: before } = $.model;
      const next = $.combine(
        ($) => $.evolve({ state }),
        isKnown(before) ? answered(before) : opened(state),
      );
      return !isKnown(before) && isInDialog($) ? next.run(focusTitle) : next;
    },
    ChangedDevice: ($, { device }) => $.evolve({ device }),
    ClickedNetwork: ($, { chainId }) => {
      const account = heldOf($.model.state.connection);
      if (account === undefined) return $.model;
      if (account.chainId === chainId) {
        return $.combine(isOver).emit(Events.Switched({ chainId }));
      }
      return $.evolve({ picked: chainId, isBack: false }).run(Move.make({ chainId }), focusTitle);
    },
    ClickedAgain: ($) => {
      const { picked } = $.model;
      return picked === null ? $.model : $.run(Move.make({ chainId: picked }), focusTitle);
    },
    ClickedClose: ($) =>
      $.combine(tellButton(PanelsMessage.RequestedClose())).emit(Events.RequestedClose()),
    ClickedBack: ($) => {
      if ($.model.picked !== null) {
        return $.evolve({ picked: null, isBack: true }).run(
          Tell.make({ what: "settle" }),
          focusTitle,
        );
      }
      return $.combine(tellButton(PanelsMessage.RequestedBack())).emit(Events.RequestedBack());
    },
    ClickedOpenWallet: ($) => $.run(Tell.make({ what: "openWallet" }), focusTitle),
  },
  subscriptions: () => [
    onDevice((device) => Message.ChangedDevice({ device })),
    onState((state) => Message.ChangedState({ state })),
  ],
  parts: walletNetworksParts,
});
