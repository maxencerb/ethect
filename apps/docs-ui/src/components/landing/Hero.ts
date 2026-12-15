/**
 * The top of the landing page: the release, the title with its last words in colour, the
 * tagline, the main links with the install command, the lesser links with the agent prompt,
 * and the transfer beside it all, over the landscape.
 *
 * Styles: `styles/landing/hero.css`.
 */
import type { Html } from "effect/ui/html";

import { Icon } from "#components/Icon";
import type { Lines } from "#domain/Fence";
import { heroLinks, release } from "#landing/content";
import { Install, type InstallOptions } from "./Install.ts";
import { Landscape } from "./Landscape.ts";
import { Transfer } from "./Transfer.ts";

export interface HeroOptions<M> {
  /** The title, from the page's frontmatter. */
  readonly title: string;
  readonly tagline: string;
  /** The transfer's program, highlighted. */
  readonly transfer: Lines;
  readonly install: InstallOptions<M>;
  /** The agent prompt, with the install command picked. */
  readonly prompt: string;
  readonly copy: (id: string, text: string) => M;
  /** What each copy button just did, by id. */
  readonly flash: (id: string) => string | undefined;
}

export const Hero = <M>(h: Html.H<M>, options: HeroOptions<M>) => {
  const [headline, accent] = options.title.split(/(?<=,) /);
  return h.section
    .class("peak-hero")
    .attr("aria-labelledby", "_top")
    .children(
      Landscape(h),
      h.div.class("landing-wrap", "hero-stage").children(
        h.div.class("intro").children(
          h.a
            .class("landing-release")
            .attrs({
              href: release.href,
              "aria-label": `View ${release.version} releases on GitHub`,
            })
            .children(`${release.version} `, Icon(h, "external", 13)),
          h.h1
            .attr("id", "_top")
            .children(headline, accent !== undefined && [" ", h.br, h.span(accent)]),
          h.p(options.tagline),
          h.div.class("actions").children(
            h.a
              .class("landing-primary")
              .attr("href", heroLinks.main.href)
              .children(`${heroLinks.main.text} `, Icon(h, "arrow", 19)),
            Install(h, options.install),
          ),
          h.div.class("utilities").children(
            ...heroLinks.more.map(({ href, text }) =>
              h.a
                .attr("href", href)
                .children(
                  `${text} `,
                  Icon(h, href.startsWith("https:") ? "external" : "arrow", 15),
                ),
            ),
            h.button
              .attrs({
                type: "button",
                "data-copied": options.flash("prompt") === undefined ? undefined : "",
              })
              .on("click", options.copy("prompt", options.prompt))
              .children(
                Icon(h, "copy", 15),
                h.span
                  .class("copy-label")
                  .attr("aria-live", "polite")
                  .children(options.flash("prompt") ?? "Copy agent prompt"),
              ),
          ),
        ),
        Transfer(h, {
          lines: options.transfer,
          copy: (text) => options.copy("transfer", text),
          flash: options.flash("transfer"),
        }),
      ),
    );
};
