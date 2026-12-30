import { Component, Subscription } from "effect/ui";
import { commands, Tell } from "./internal/commands.ts";
import { anyDevice, start } from "./internal/data.ts";
import { after, onDevice, onState } from "./internal/following.ts";
import { hasNewLink, isKnown, isRequest, requestOf } from "./internal/reading.ts";
import {
  WalletRequestDef,
  WalletRequestEvents as Events,
  WalletRequestMessage as Message,
} from "./internal/request/def.ts";
import { walletRequestView } from "./internal/request/view.ts";

export { WalletRequestEvents, WalletRequestProps } from "./internal/request/def.ts";

/**
 * What waits in the wallet: a message, a payment, another network. It says where to look, and has the
 * link that opens the app of a phone, or the button that opens the window a browser refused. It is
 * above the page and does not block it, and goes once the wallet answered.
 *
 * A wallet that is asked to connect is not shown here: {@link WalletList} shows it.
 */
export const WalletRequest = WalletRequestDef.make({
  init: () => ({ state: start(), device: anyDevice, leads: false, late: null, long: null }),
  update: {
    ChangedState: ($, { state }) => {
      const { device, late, state: before } = $.model;
      const { waiting } = state;
      // what waited before this was there to say it waits for long enough
      const isOld = !isKnown(before) && waiting !== null;
      const $next = $.evolve({ state, late: isOld ? waiting.id : late });
      return device.system !== "other" && waiting?.for !== "Connect" && hasNewLink(before, state)
        ? $next.run(Tell.make({ what: "openApp" }))
        : $next;
    },
    ChangedDevice: ($, { device }) => $.evolve({ device }),
    ChangedLead: ($, { leads }) => $.evolve({ leads }),
    PassedAtOnce: ($, { id }) => $.evolve({ late: id }),
    PassedLong: ($, { id }) => $.evolve({ long: id }),
    FollowedLink: ($) => $.model,
    ClickedOpenWindow: ($) => $.run(Tell.make({ what: "openWallet" })),
    ClickedClose: ($) =>
      requestOf($.model.state) === undefined
        ? $.model
        : $.run(Tell.make({ what: "dismiss" })).emit(Events.Closed()),
  },
  subscriptions: ({ model: { late, long, state } }) => {
    const { waiting } = state;
    const id = isRequest(waiting) ? waiting.id : undefined;
    return [
      onDevice((device) => Message.ChangedDevice({ device })),
      onState((state) => Message.ChangedState({ state })),
      id !== undefined &&
        late !== id &&
        Subscription.make("late", id, (id) => after("1 second", Message.PassedAtOnce({ id }))),
      id !== undefined &&
        long !== id &&
        Subscription.make("long", id, (id) => after("4 seconds", Message.PassedLong({ id }))),
    ];
  },
  view: walletRequestView,
}).pipe(Component.provide(commands));
