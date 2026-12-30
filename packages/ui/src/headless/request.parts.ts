import type { Told } from "../internal/service.ts";
import { Component, Mount } from "effect/ui";
import { Place } from "../internal/following.ts";
import { only, orSays, press, ROOTS, textPart } from "../internal/parts.ts";
import { requestOf } from "../internal/reading.ts";
import { requestScreen } from "../internal/request/screen.ts";
import { textsOf } from "../internal/text/say.ts";
import { WalletRequestMessage as Message } from "./request.def.ts";
import type { WalletRequestProps } from "./request.def.ts";
import type { WalletRequestModel } from "./request.def.ts";
import type { Html } from "effect/ui/html";

const told = (told: Told) =>
  told._tag === "Leads" ? Message.ChangedLead({ leads: told.leads }) : Component.noop;

/** What the parts are made from. */
type P = Component.PartsHelper<Message, WalletRequestProps, Html.Elements>;

/** The parts of `WalletRequest`, and what it shows. */
export const walletRequestParts = (
  p: P,
  { device, late, leads, long, state }: typeof WalletRequestModel.Type,
) => {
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
};
