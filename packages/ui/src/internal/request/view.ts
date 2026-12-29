import { Effect } from "effect";
import { Component, Mount } from "effect/ui";
import { Place } from "../following.ts";
import { Head, Title } from "../look/head.ts";
import { Icon } from "../look/icons.ts";
import { Action, LinkAction } from "../look/panel.ts";
import { part } from "../look/part.ts";
import { Asked } from "../look/picture.ts";
import { hasMenu, nameOf, walletOf } from "../look/wallets.ts";
import { opensHere, type Request, requestOf } from "../reading.ts";
import type { Told } from "../service.ts";
import { en } from "../text/en.ts";
import { type Key, say } from "../text/say.ts";
import {
  WalletRequestDef,
  WalletRequestMessage as Message,
  type WalletRequestModel,
} from "./def.ts";

type Model = typeof WalletRequestModel.Type;

const sentences: Record<Request["for"], Key> = {
  Sign: "request.sign",
  Send: "request.send",
  Switch: "request.switch",
  Watch: "request.watch",
};

/** A small reminder, in a corner of the page, which goes on: the wallet is asked, and is elsewhere. */
const reminder = WalletRequestDef.fragment(
  (h, { device, long, state }: Model, { for: what, id, shows, wallet: walletId }: Request) => {
    const { language = en } = h.props;
    const wallet = walletOf(state.wallets, walletId);
    const names = { wallet: nameOf(wallet) };
    return h.div
      .class("ethect-reminder")
      .popover("manual", true)
      .children(
        Asked(h, wallet),
        h.div(
          h.p(say(h, language, sentences[what], names)),
          shows?._tag === "App" &&
            h.p.class("ethect-hint").children(say(h, language, "request.phone", names)),
          long === id &&
            hasMenu(wallet, device) &&
            h.p.class("ethect-hint").children(language["screen.lookup"]),
        ),
        h.button
          .class("ethect-round")
          .attrs({ type: "button", "aria-label": language["nav.close"] })
          .on("click", Message.ClickedClose())
          .children(Icon(h, "close")),
      );
  },
);

/**
 * A browser gives the focus back, after a dialog, to what had it before. When the request comes with the
 * connection itself, that is a list which is closing: its button takes the focus first.
 */
const AfterPanel = Mount.make("AfterPanel", { beforeCommit: true }, (dialog: Element) =>
  Effect.sync(() => {
    const button = dialog.closest(".ethect-button");
    if (button?.querySelector(".ethect-popup[inert]") != null) {
      button.querySelector<HTMLElement>("[data-final-focus]")?.focus({ preventScroll: true });
    }
    return Component.noop;
  }),
);

/** The wallet opens in a press here, and nowhere else: the page waits for it. It is there at once. */
const prompt = WalletRequestDef.fragment(
  (h, { device, state }: Model, { for: what, shows, wallet: walletId }: Request) => {
    const { language = en } = h.props;
    const wallet = walletOf(state.wallets, walletId);
    const names = { wallet: nameOf(wallet) };
    const open = say(h, language, "screen.open", names);
    return h.dialog
      .class("ethect-popup ethect-prompt")
      .attrs({
        "aria-labelledby": h.id("title"),
        "data-sheet": device.isNarrow ? "" : undefined,
        // A panel that is open takes each press beside it, but for one on what is live.
        "aria-live": "off",
      })
      .modal(true)
      .onMount(AfterPanel())
      .on("cancel", Message.ClickedClose())
      .children(
        Head(h, language, { back: false, close: Message.ClickedClose(), children: [] }),
        h.div
          .class("ethect-center")
          .children(
            Asked(h, wallet, false),
            Title(h, {}, say(h, language, sentences[what], names)),
            shows?._tag === "Window" &&
              h.p.class("ethect-description").children(say(h, language, "error.blocked", names)),
            (shows?._tag === "App"
              ? LinkAction(h, { href: shows.link, message: Message.FollowedLink() }, open)
              : Action(h, Message.ClickedOpenWindow(), open)
            ).attr("autofocus", ""),
          ),
      );
  },
);

const told = (told: Told) =>
  told._tag === "Leads" ? Message.ChangedLead({ leads: told.leads }) : Component.noop;

export const walletRequestView = WalletRequestDef.view((h, model) => {
  const { device, late, leads, state } = model;
  const request = leads ? requestOf(state) : undefined;
  const isPressed = request !== undefined && opensHere(request, device.system);
  return h.div
    .class("ethect-part ethect-request")
    .attrs(part(h.props))
    .onMount(Place({ what: "Request", open: null }).pipe(Mount.map(told)))
    .children(
      // It is in the page before there is something to say: a screen reader then says it.
      h.div
        .attr("role", "status")
        .children(
          request !== undefined && !isPressed && late === request.id && reminder(h, model, request),
        ),
      isPressed && prompt(h, model, request),
    );
});
