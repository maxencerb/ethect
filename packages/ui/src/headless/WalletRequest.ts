import { Component, Mount, Subscription } from "effect/ui";
import { Tell } from "../internal/commands.ts";
import { anyDevice, start } from "../internal/data.ts";
import { after, onDevice, onState, Place } from "../internal/following.ts";
import { only, orSays, press, ROOTS, textPart } from "../internal/parts.ts";
import { hasNewLink, isKnown, isRequest, requestOf } from "../internal/reading.ts";
import { requestScreen } from "../internal/request/screen.ts";
import type { Told } from "../internal/service.ts";
import { textsOf } from "../internal/text/say.ts";
import {
  WalletRequestDef,
  WalletRequestEvents as Events,
  WalletRequestMessage as Message,
} from "./request.def.ts";

export { WalletRequestEvents, WalletRequestProps } from "./request.def.ts";

const told = (told: Told) =>
  told._tag === "Leads" ? Message.ChangedLead({ leads: told.leads }) : Component.noop;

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
    ClickedOpenWallet: ($) => $.run(Tell.make({ what: "openWallet" })),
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
  parts: (p, { device, late, leads, long, state }) => {
    const texts = textsOf(p.props.language);
    const waits = leads ? requestOf(state) : undefined;
    const request = waits && requestScreen(texts, device, state, waits, { late, long });
    return {
      /** What waits in the wallet. None: there is nothing to say. */
      request,

      /** It is on the page all along, so that the service knows of a place that says what waits. */
      root: p.part(ROOTS, (b) =>
        b.onMount(Place({ what: "Request", open: null }).pipe(Mount.map(told))),
      ),
      /** It is there before it says something: a screen reader then says it. */
      status: p.part(ROOTS, (b) => b.attr("role", "status")),
      title: p.part(["h1", "h2", "h3", "p", "strong", "span"], (b) =>
        b.forward(orSays(request?.title ?? "")),
      ),
      text: textPart(p, request?.text),
      /** Opens the wallet, where it opens by a press on the page alone. */
      action: only(
        request?.action !== undefined,
        press(p, Message.ClickedOpenWallet(), request?.action?.text ?? ""),
      ),
      /** The wallet still waits: the button has its mark. */
      close: press(p, Message.ClickedClose(), texts["nav.close"]),
      /** One that holds the page, for what has to be pressed. Its Escape is the same as `close`. */
      dialog: p.part("dialog", (b) => b.modal(true).on("cancel", Message.ClickedClose())),

      isNarrow: device.isNarrow,
    };
  },
});
