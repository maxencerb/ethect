/**
 * "On this page": the `##` and `###` headings of a page, as links to their anchors.
 */
import type { Html } from "effect/ui/html";

import type { OutlineEntry } from "#domain/Document";

export const Outline = <M>(h: Html.H<M>, entries: ReadonlyArray<OutlineEntry>) =>
  entries.length > 0 &&
  h.nav
    .class("outline")
    .attr("aria-labelledby", "outline-title")
    .children(
      h.p.attr("id", "outline-title").class("outline-title").children("On this page"),
      h.ul(
        entries.map((entry) =>
          h.li
            .key(entry.id)
            .class(`depth-${entry.depth}`)
            .children(h.a.attr("href", `#${entry.id}`).children(entry.text)),
        ),
      ),
    );
