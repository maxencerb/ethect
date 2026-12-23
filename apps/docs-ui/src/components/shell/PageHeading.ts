/**
 * The top of a documentation page: the section it is in, its title, and the page actions.
 *
 * A title with a long unbroken word (`Signature.recoverAuthorization`) gets break points after
 * each dot and before each capital, so it wraps on a phone instead of overflowing.
 */
import type { Html } from "effect/ui/html";

import { Icon } from "#components/Icon";
import { sectionOf } from "#navigation/tree";
import { pageHref } from "#routes";
import { PageActions } from "./PageActions.ts";

export interface PageHeadingOptions {
  readonly slug: string;
  readonly title: string;
}

const breakable = (title: string): ReadonlyArray<string> =>
  /\S{16,}/.test(title) ? title.split(/(?<=\.)|(?<=[a-z0-9])(?=[A-Z])/) : [title];

export const PageHeading = <M>(h: Html.H<M>, { slug, title }: PageHeadingOptions) => {
  const section = sectionOf(slug);
  return h.div
    .class("page-heading")
    .children(
      section !== undefined &&
        h.div
          .class("section-label")
          .children(
            Icon(h, section === "Guides" ? "guide" : "reference", 16),
            h.a.attr("href", pageHref("getting-started/quick-start")).children("Docs"),
            h.span.attr("aria-hidden", "true").children("/"),
            section,
          ),
      h.h1
        .attr("id", "_top")
        .children(
          breakable(title).flatMap((word, index) => (index === 0 ? [word] : [h.wbr, word])),
        ),
      PageActions(h, { key: slug, props: { markdown: `/${slug}.md` } }),
    );
};
