/**
 * The pages read before and after this one, in the order of the navigation tree.
 */
import type { Html } from "effect/ui/html";

import { Icon } from "#components/Icon";
import { neighbours } from "#navigation/tree";
import type { Link } from "#navigation/sidebar";
import { pageHref } from "#routes";

const Neighbour = <M>(h: Html.H<M>, link: Link, rel: "prev" | "next") =>
  h.a
    .class(rel)
    .attrs({ href: pageHref(link.slug), rel })
    .children(
      h.span.children(
        h.span.class("direction").children(rel === "prev" ? "Previous" : "Next"),
        h.span.class("title").children(link.label),
      ),
      Icon(h, "arrow", 18),
    );

export const Pagination = <M>(h: Html.H<M>, slug: string) => {
  const { previous, next } = neighbours(slug);
  return h.nav
    .class("pagination")
    .attr("aria-label", "Pages")
    .children(
      previous === undefined ? h.span : Neighbour(h, previous, "prev"),
      next !== undefined && Neighbour(h, next, "next"),
    );
};
