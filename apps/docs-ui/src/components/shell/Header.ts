/**
 * The bar at the top of every page: the wordmark, the two sections, search, the social links
 * and the version, and on a phone the button that opens the navigation.
 */
import type { Html } from "effect/ui/html";

import { Icon } from "#components/Icon";
import { Mark } from "#components/Mark";
import { type Section, sectionOf } from "#navigation/tree";
import { pageHref } from "#routes";
import { REPO_URL, SITE_TITLE, VERSION } from "#site";
import { MENU_ID } from "./Navigator.ts";
import { Social } from "./Social.ts";

const sections = [
  { label: "Guides", slug: "guides/contracts" },
  { label: "Reference", slug: "reference/contract" },
] as const;

/** JSON-RPC is the layer under the reference: its pages light the Reference link. */
const lit = (section: Section | undefined) => (section === "JSON-RPC" ? "Reference" : section);

export const Header = <M>(h: Html.H<M>, slug: string) => {
  const active = lit(sectionOf(slug));
  return h.header.class("site-header").children(
    h.a
      .class("wordmark")
      .attrs({ href: "/", "aria-label": `${SITE_TITLE} home` })
      .children(Mark(h, { idle: true }), h.span.attr("translate", "no").children(SITE_TITLE)),
    h.nav
      .class("site-sections")
      .attr("aria-label", "Sections")
      .children(
        sections.map(({ label, slug }) =>
          h.a
            .key(label)
            .attrs({ href: pageHref(slug), "aria-current": active === label ? "true" : undefined })
            .children(label),
        ),
      ),
    h.div.class("site-search").children(Icon(h, "search", 18)),
    h.div.class("site-meta").children(
      Social(h),
      h.a
        .class("site-version")
        .attrs({ href: `${REPO_URL}/releases`, title: "Releases" })
        .children(`v${VERSION}`),
    ),
    h.button
      .class("menu-button")
      .attrs({ type: "button", popovertarget: MENU_ID, "aria-label": "Menu" })
      .children(Icon(h, "menu", 26)),
  );
};
