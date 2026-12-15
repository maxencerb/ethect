/**
 * The landing page's footer: the wordmark, where to go, the license and who built it.
 *
 * Styles: `styles/landing/footer.css`.
 */
import type { Html } from "effect/ui/html";

import { Icon } from "#components/Icon";
import { Mark } from "#components/Mark";
import { AUTHOR_URL, NPM_URL, REPO_URL, SITE_TITLE } from "#site";

const links = [
  { label: "Quick start", href: "/getting-started/quick-start" },
  { label: "Guides", href: "/guides/contracts" },
  { label: "Reference", href: "/reference/contract" },
  { label: "JSON-RPC", href: "/rpc" },
  { label: "Coming from viem", href: "/getting-started/coming-from-viem" },
  { label: "GitHub", href: REPO_URL },
  { label: "npm", href: NPM_URL },
  // A file, not a page the router can show.
  { label: "llms.txt", href: "/llms.txt", rel: "external" },
] as const;

export const Footer = <M>(h: Html.H<M>) =>
  h.footer.class("landing-wrap", "footer", "not-content").children(
    h.a
      .class("footer-mark")
      .attrs({ href: "/", "aria-label": `${SITE_TITLE} home` })
      .children(Mark(h, { size: 30 }), h.span.attr("translate", "no").children(SITE_TITLE)),
    h.nav.attr("aria-label", "Footer").children(
      links.map((link) =>
        h.a
          .key(link.label)
          .attrs({ href: link.href, rel: "rel" in link ? link.rel : undefined })
          .children(link.label),
      ),
    ),
    h.small(
      "MIT license · Built by ",
      h.a.attr("href", AUTHOR_URL).children("Maxence ", Icon(h, "external", 12)),
    ),
  );
