/**
 * A heading with an id, and a link to it that shows on hover. The ids are those of
 * `domain/Document.ts`, which the page's outline links to.
 */
import type { Html, Markdown } from "effect/ui/html";

export const Heading = <M, R>(
  h: Html.H<M>,
  level: Markdown.HeadingLevel,
  id: string,
  content: Markdown.InlineContent<M, R>,
) =>
  h[`h${level}`].attr("id", id).children(
    content,
    h.a
      .class("anchor")
      .attrs({ href: `#${id}`, "aria-label": "Link to this section" })
      .children("#"),
  );
