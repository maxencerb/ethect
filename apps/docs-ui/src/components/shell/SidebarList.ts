/**
 * One level of the navigation tree: a link per page, and a group that opens on its items.
 *
 * A group starts open unless it is `collapsed`, and opens when it holds the page shown. Its
 * `open` is an attribute, not the controlled property: a group the reader opened or closed
 * keeps that state while they move between pages.
 */
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { Icon } from "#components/Icon";
import type { Item } from "#navigation/sidebar";
import { holds, isGroup } from "#navigation/tree";
import { pageHref } from "#routes";

export interface SidebarListOptions<M> {
  readonly items: ReadonlyArray<Item>;
  /** The page shown. */
  readonly slug: string;
  /** Sent when a link is followed: the menu closes on a phone. */
  readonly followed: M;
}

const Badge = <M>(h: Html.H<M>, badge: string | undefined) =>
  badge !== undefined && h.code.attr("translate", "no").children(badge);

export const SidebarList = <M>(h: Html.H<M>, options: SidebarListOptions<M>): View.Content<M> =>
  h.ul(
    options.items.map((item) =>
      h.li.key(item.label).children(
        isGroup(item)
          ? h.details
              .attr("open", !item.collapsed || holds(item, options.slug) ? "" : undefined)
              .children(
                h.summary.children(
                  h.span.children(item.label),
                  Badge(h, item.badge),
                  Icon(h, "chevron", 16),
                ),
                SidebarList(h, { ...options, items: item.items }),
              )
          : h.a
              .attrs({
                href: pageHref(item.slug),
                "aria-current": item.slug === options.slug ? "page" : undefined,
              })
              .on("click", options.followed)
              .children(h.span.children(item.label), Badge(h, item.badge)),
      ),
    ),
  );
