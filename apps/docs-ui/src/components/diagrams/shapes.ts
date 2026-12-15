/**
 * The frame every diagram is drawn in, and the shapes they share: a node, a wire, a title and
 * a note. Styles: `styles/diagrams.css`.
 *
 * The stage is `aria-hidden`, and the Markdown twins drop it: the caption, from `captions.ts`,
 * is the text alternative, and states the whole mechanism.
 *
 * Who is asked has one colour everywhere, here and in the request lists: `is-node` for your
 * node, `is-wallet` for the wallet.
 */
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { captions, type DiagramName } from "./captions.ts";

type Classes = ReadonlyArray<string | false | undefined>;

export const Frame = <M>(h: Html.H<M>, name: DiagramName, stage: View.Content<M>) =>
  h.figure
    .class("ethect-diagram")
    .attr("data-diagram", name)
    .children(
      h.div
        .class("ethect-diagram__stage")
        .attr("aria-hidden", "true")
        .children(h.div.class("ethect-dg", "not-content").children(stage)),
      h.figcaption.class("ethect-diagram__caption").children(captions[name]),
    );

/** A rounded box that holds a name. */
export const node = <M>(h: Html.H<M>, text: string, ...classes: Classes) =>
  h.span.class("ethect-dg-node", ...classes).children(text);

/** A line with an open arrowhead, pointing right; `is-down` points down. */
export const wire = <M>(h: Html.H<M>, ...classes: Classes) =>
  h.span.class("ethect-dg-wire", ...classes);

/** What a lane or a panel is, in words. */
export const title = <M>(h: Html.H<M>, text: string, ...classes: Classes) =>
  h.p.class("ethect-dg-said", "ethect-dg-title", ...classes).children(text);

/** What something holds or does, in words; `code` keeps the mono font, for a value. */
export const note = <M>(h: Html.H<M>, text: string, ...classes: Classes) =>
  h.span.class("ethect-dg-note", "ethect-dg-said", ...classes).children(text);

/** A value, in the mono font. */
export const value = <M>(h: Html.H<M>, text: string) => h.p.class("ethect-dg-note").children(text);
