/**
 * The head of a page for search engines and link previews: its title, description, canonical
 * URL and Open Graph tags. Every page calls it from its `head`.
 */
import { Head } from "effect/ui";
import { HtmlHead } from "effect/ui/html";

import { SITE_TITLE, SITE_URL } from "../site.ts";

export interface SeoOptions {
  readonly title: string;
  readonly description: string;
  /** The page's path, `/guides/ssr`. */
  readonly path: string;
}

export const Seo = ({ title, description, path }: SeoOptions) => {
  const url = `${SITE_URL}${path}`;
  return [
    Head.title(title),
    HtmlHead.meta({ name: "description", content: description }),
    HtmlHead.link({ rel: "canonical", href: url }),
    HtmlHead.meta({ property: "og:title", content: title }),
    HtmlHead.meta({ property: "og:description", content: description }),
    HtmlHead.meta({ property: "og:url", content: url }),
    HtmlHead.meta({ property: "og:type", content: "article" }),
    HtmlHead.meta({ property: "og:site_name", content: SITE_TITLE }),
    HtmlHead.meta({ name: "twitter:card", content: "summary" }),
  ];
};
