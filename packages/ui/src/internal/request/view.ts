import { Effect, Schema } from "effect";
import { Component, Mount } from "effect/ui";
import { Html } from "effect/ui/html";
import { WalletRequestEvents as Events } from "../../headless/request.def.ts";
import { WalletCode } from "../../headless/WalletCode.ts";
import type { WalletRequest as Headless } from "../../headless/WalletRequest.ts";
import { Cross, Head } from "../look/head.ts";
import { Icon } from "../look/icons.ts";
import { part } from "../look/part.ts";
import { Asked } from "../look/picture.ts";
import { type Look, look } from "../props.ts";
import { said, textsOf } from "../text/say.ts";
import type { RequestScreen } from "./screen.ts";

/** What `WalletRequest` is given. All of it can be left out. */
export interface WalletRequestProps extends Look {}
export const WalletRequestProps: Schema.Codec<WalletRequestProps> = Schema.Struct(look);

const Def = Html.component({
  name: "WalletRequest",
  props: WalletRequestProps,
  model: Schema.Null,
  message: Events,
  events: Events,
});
type Parts = Component.Headless.Parts<typeof Headless>;

/** A small reminder, in a corner of the page, which goes on: the wallet is asked, and is elsewhere. */
const reminder = Def.fragment((h, parts: Parts, { text, title, wallet }: RequestScreen) =>
  h.div
    .class("ethect-reminder")
    .popover("manual", true)
    .children(
      Asked(h, wallet),
      h.div(
        h.p(said(h, title)),
        text !== undefined && h.p.class("ethect-hint").children(said(h, text)),
      ),
      Cross(h, textsOf(h.props.language), parts.close),
    ),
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

/** What opens the wallet: a button for its window, or the link to its app. It has the focus. */
const opener = Def.fragment((h, parts: Parts, { action, link }: RequestScreen) => {
  const words = h.span(said(h, action?.text ?? ""));
  const button = parts
    .action(h.button.class("ethect-action").attr("autofocus", ""))
    ?.children(words);
  if (link === undefined || button === undefined) return button;
  return WalletCode(h, {
    props: link,
    view: ({ link }) =>
      link(h.a.class("ethect-action").attr("autofocus", ""))?.children(
        words,
        Icon(h, "external"),
      ) ?? button,
  });
});

/** The wallet opens in a press here, and nowhere else: the page waits for it. It is there at once. */
const prompt = Def.fragment((h, parts: Parts, request: RequestScreen) => {
  const { text, title, wallet } = request;
  return parts
    .dialog(h.dialog.class("ethect-popup ethect-prompt"))
    .attrs({
      "aria-labelledby": h.id("title"),
      "data-sheet": parts.isNarrow ? "" : undefined,
      // A panel that is open takes each press beside it, but for one on what is live.
      "aria-live": "off",
    })
    .onMount(AfterPanel())
    .children(
      Head(h, textsOf(h.props.language), { back: false, close: parts.close, children: [] }),
      h.div.class("ethect-center").children(
        Asked(h, wallet, false),
        h.h2
          .class("ethect-title")
          .attrs({ id: h.id("title"), tabindex: "-1" })
          .children(said(h, title)),
        text !== undefined && h.p.class("ethect-description").children(said(h, text)),
        opener(h, parts, request),
      ),
    );
});

/** The look of `WalletRequest`, over what it does. */
export const walletRequestOver = (Does: typeof Headless) =>
  Def.make({
    init: () => null,
    update: ($, event) => $.emit(event),
    view: (h) =>
      Does(h, {
        props: { language: textsOf(h.props.language) },
        onEmit: (event) => event,
        view: (parts) => {
          const { request } = parts;
          return parts
            .root(h.div.class("ethect-part ethect-request").attrs(part(h.props)))
            .children(
              // It is in the page before there is something to say: a screen reader then says it.
              parts
                .status(h.div)
                .children(
                  request !== undefined &&
                    request.action === undefined &&
                    reminder(h, parts, request),
                ),
              request?.action !== undefined && prompt(h, parts, request),
            );
        },
      }),
  });
