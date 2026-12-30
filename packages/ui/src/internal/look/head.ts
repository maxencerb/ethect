import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import type { Placed } from "../props.ts";
import type { Texts } from "../text/language.ts";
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
  part?: View.Part<"h1" | "h2" | "h3", []>,
) => {
  const id = titleId ?? h.id("title");
  const drawn = h.h2.class("ethect-title");
  return part
    ? part(drawn).attr("id", id).children(children)
    : drawn
        .ref(title)
        .attrs({ id, tabindex: "-1", autofocus: titleId === undefined ? undefined : "" })
        .children(children);
};

/** The part of a button. */
type Press = View.OptionalPart<"button", []>;

const round = <M>(h: Html.H<M>, press: Press | M, words: string, icon: "back" | "close") => {
  const button = h.button.class("ethect-round").attrs({ type: "button", "aria-label": words });
  return typeof press === "function"
    ? (press as Press)(button)?.children(Icon(h, icon))
    : button.on("click", () => press as M).children(Icon(h, icon));
};

/** View: the cross that closes. */
export const Cross = <M>(h: Html.H<M>, texts: Texts, close: Press | M) =>
  round(h, close, texts["nav.close"], "close");

/**
 * View: the top of a panel. The arrow back comes first, then what the panel is called, then the
 * cross: it is the order of the keyboard too.
 */
export const Head = <M, C extends View.Input<M, any>>(
  h: Html.H<M>,
  texts: Texts,
  {
    back,
    children,
    close,
  }: { readonly back: Press | M | false; readonly close: Press | M | false; children: C },
) =>
  h.div
    .class("ethect-head")
    .children(
      back !== false && round(h, back, texts["nav.back"], "back"),
      children,
      close !== false && Cross(h, texts, close),
    );
