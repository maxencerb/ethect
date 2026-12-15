/**
 * The frame of every documentation page: the header, the navigation, and the page in `main`.
 */
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { pageHref } from "#routes";
import { SITE_TITLE } from "../site.ts";

export interface ShellOptions<C> {
  /** The slug of the page shown, to mark it in the navigation. */
  readonly slug: string;
  readonly children: C;
}

export const Shell = <M, C extends View.Children<M>>(h: Html.H<M>, options: ShellOptions<C>) =>
  h.div.class("shell").children(
    h.header
      .class("site-header")
      .children(h.a.class("wordmark").attr("href", "/").children(SITE_TITLE)),
    h.nav
      .class("site-nav")
      .attr("aria-label", "Documentation")
      .children(h.a.attr("href", pageHref("guides/ssr")).children("Render on the server")),
    h.main.class("site-main").children(options.children),
  );
