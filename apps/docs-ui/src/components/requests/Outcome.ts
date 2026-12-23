/**
 * What a row or a case ends with: what it gives, or the failure it ends in. Each has a sign of
 * its own before the words, an arrow or a cross, so the colour is not what tells them apart.
 */
import type { Html } from "effect/ui/html";

import { Inline } from "../Inline.ts";

export interface Ends {
  readonly gives: string | undefined;
  readonly fails: string | undefined;
}

export const Outcome = <M>(h: Html.H<M>, { gives, fails }: Ends) => [
  gives !== undefined &&
    h.span
      .class("ethect-rq-gives")
      .children(Sign(h, "M1.5 6h8.5M7 3l3 3-3 3"), Hidden(h, "gives "), Inline(h, gives)),
  fails !== undefined &&
    h.span
      .class("ethect-rq-fails")
      .children(Sign(h, "M3 3l6 6M9 3l-6 6"), Hidden(h, "fails with "), Inline(h, fails)),
];

const Sign = <M>(h: Html.H<M>, d: string) =>
  h.svg
    .attrs({
      viewBox: "0 0 12 12",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.25",
      "aria-hidden": "true",
    })
    .children(h.path.attrs({ d, "stroke-linecap": "round", "stroke-linejoin": "round" }));

const Hidden = <M>(h: Html.H<M>, text: string) => h.span.class("ethect-rq-sr").children(text);
