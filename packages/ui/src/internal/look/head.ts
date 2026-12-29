import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import type { Placed } from "../props.ts";
import type { Language } from "../text/language.ts";
import { Icon } from "./icons.ts";

/** The title of what a panel shows. It takes the focus each time that changes. */
export const title = Html.ref("ethect.title", "h2");

/**
 * View: the title of a panel. In a dialog it has the id that names the dialog, and the kit gives it
 * the focus as the dialog opens.
 */
export const Title = <M, C extends View.Input<M, any>>(
  h: Html.H<M>,
  { titleId }: Placed,
  children: C,
) =>
  h.h2
    .class("ethect-title")
    .ref(title)
    .attrs({
      id: titleId ?? h.id("title"),
      tabindex: "-1",
      autofocus: titleId === undefined ? undefined : "",
    })
    .children(children);

/**
 * View: the top of a panel. The arrow back comes first, then what the panel is called, then the
 * cross: it is the order of the keyboard too.
 */
export const Head = <M, C extends View.Input<M, any>>(
  h: Html.H<M>,
  language: Language,
  { back, children, close }: { readonly back: M | false; readonly close: M | false; children: C },
) =>
  h.div.class("ethect-head").children(
    back !== false &&
      h.button
        .class("ethect-round")
        .attrs({ type: "button", "aria-label": language["nav.back"] })
        .on("click", () => back)
        .children(Icon(h, "back")),
    children,
    close !== false &&
      h.button
        .class("ethect-round")
        .attrs({ type: "button", "aria-label": language["nav.close"] })
        .on("click", () => close)
        .children(Icon(h, "close")),
  );
