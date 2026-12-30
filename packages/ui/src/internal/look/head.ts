import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import type { Placed } from "../props.ts";
import type { Texts } from "../text/language.ts";
import { Icon } from "./icons.ts";

/** The title of what a panel shows. It takes the focus each time that changes. */
export const title = Html.ref("ethect.title", "h2");

/** View: the title of a panel, with the id that names the dialog, or the region, that it is of. */
export const Title = <M, C extends View.Input<M, any>>(
  h: Html.H<M>,
  { titleId }: Placed,
  part: View.Part<"h1" | "h2" | "h3", []>,
  children: C,
) =>
  part(h.h2.class("ethect-title"))
    .attr("id", titleId ?? h.id("title"))
    .children(children);

/** The part of a button. */
type Press = View.OptionalPart<"button", []>;

const round = <M>(h: Html.H<M>, press: Press, words: string, icon: "back" | "close") =>
  press(h.button.class("ethect-round").attr("aria-label", words))?.children(Icon(h, icon));

/** View: the cross that closes. */
export const Cross = <M>(h: Html.H<M>, texts: Texts, close: Press) =>
  round(h, close, texts["nav.close"], "close");

/**
 * View: the top of a panel. The arrow back comes first, then what the panel is called, then the
 * cross: it is the order of the keyboard too.
 */
export const Head = <M, C extends View.Input<M, any>>(
  h: Html.H<M>,
  texts: Texts,
  { back, children, close }: { readonly back?: Press; readonly close: Press | false; children: C },
) =>
  h.div
    .class("ethect-head")
    .children(
      back && round(h, back, texts["nav.back"], "back"),
      children,
      close !== false && Cross(h, texts, close),
    );
