import { focusTitle, Move, Tell } from "../internal/commands.ts";
import { anyDevice, start, type State } from "../internal/data.ts";
import { onDevice, onState } from "../internal/following.ts";
import { OrElse } from "../internal/look/picture.ts";
import type { Asks } from "../internal/look/screen.ts";
import type { ShownNetwork } from "../internal/look/shown.ts";
import { allNetworks, oneNetwork } from "../internal/networks/screen.ts";
import { canGoBack, isInDialog, Panels, PanelsMessage } from "../internal/panels.ts";
import { only, PICTURE, press, ROOTS, textPart, titlePart } from "../internal/parts.ts";
import { hasNewLink, heldOf, isKnown, isRequest } from "../internal/reading.ts";
import { textsOf } from "../internal/text/say.ts";
import {
  WalletNetworksDef,
  WalletNetworksEvents as Events,
  WalletNetworksMessage as Message,
} from "./networks.def.ts";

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
  parts: (p, { device, isBack, picked, state }) => {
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
      icon: p.part("img", (b, { icon, instead }: Pick<ShownNetwork, "icon" | "instead">) =>
        b.attrs({ ...PICTURE, src: icon ?? instead }).onMount(OrElse({ instead })),
      ),
      /** To what was there before. On the first screen, to the panel that opened this one. */
      back: only(
        picked !== null || canGoBack(p),
        press(p, Message.ClickedBack(), texts["nav.back"]),
      ),
      close: press(p, Message.ClickedClose(), texts["nav.close"]),

      /** Which way the screen came: on, or back. For a transition. */
      comes: isBack ? ("back" as const) : ("on" as const),
    };
  },
});
