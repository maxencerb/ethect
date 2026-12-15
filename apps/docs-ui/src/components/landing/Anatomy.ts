/**
 * The transfer's type, `Effect<Receipt, Tx.Failure<never>, Sender | Transport>`, with each part a
 * radio: the part picked lights its definition below. CSS does the lighting, so it works before
 * the page hydrates.
 *
 * Styles: `styles/landing/anatomy.css`.
 */
import type { Html } from "effect/ui/html";

import { anatomy } from "#landing/content";
import { Text } from "./Text.ts";

export const Anatomy = <M>(h: Html.H<M>) =>
  h.fieldset.class("anatomy").children(
    h.legend.class("sr-only").children("Highlight part of the transfer’s Effect type"),
    h.div
      .class("type")
      .attr("translate", "no")
      .children(
        "Effect<",
        ...anatomy.map((part, index) =>
          h.span.class("parameter").children(
            h.label(
              h.input.attrs({
                type: "radio",
                name: "effect-type",
                checked: index === 0 ? "" : undefined,
                "aria-describedby": `definition-${index}`,
              }),
              h.span(part.type),
            ),
            index < anatomy.length - 1 ? "," : ">",
          ),
        ),
      ),
    h.dl(
      anatomy.map((part, index) =>
        h.div
          .attr("id", `definition-${index}`)
          .children(
            h.dt(part.term, h.span.class("sr-only").children(`: ${part.type}`)),
            h.dd(Text(h, part.detail)),
          ),
      ),
    ),
  );
