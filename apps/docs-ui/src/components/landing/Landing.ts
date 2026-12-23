/**
 * The landing page's Markdown, rendered: its sections, and a view for each island of
 * `domain/Landing.ts`. A link around code gets an arrow, as a pointer into the reference.
 *
 * Code fences are numbered in document order, as `build/markdown.ts` highlighted them.
 */
import { type Html, Markdown } from "effect/ui/html";

import { Icon } from "#components/Icon";
import { Code } from "#components/markdown/Code";
import type { Lines } from "#domain/Fence";
import { LandingIslands } from "#domain/Landing";
import { Anatomy } from "./Anatomy.ts";
import { Closing } from "./Closing.ts";
import { Entries } from "./Entries.ts";
import { Footer } from "./Footer.ts";
import type { InstallOptions } from "./Install.ts";
import { Runs, type RunsOptions } from "./Runs.ts";
import { Status } from "./Status.ts";

export interface LandingOptions<M> {
  readonly document: Markdown.Document;
  readonly code: ReadonlyArray<Lines>;
  /** The fence just copied, if any. */
  readonly copied: number | null;
  readonly copyFence: (block: number) => M;
  readonly install: InstallOptions<M>;
  readonly runs: RunsOptions<M>;
}

export const Landing = <M>(h: Html.H<M>, options: LandingOptions<M>) =>
  Markdown.view(h, options.document, {
    views: {
      CodeBlock: (h, block, index) =>
        Code(h, block, {
          lines: options.code[index],
          titled: true,
          copy: options.copyFence(index),
          copied: options.copied === index,
        }),
      Link: (h, link, content) =>
        h.a
          .attr("href", link.url)
          .children(
            content,
            link.content.some((inline) => inline._tag === "InlineCode") && Icon(h, "arrow", 14),
          ),
    },
    islands: Markdown.islandsFor(LandingIslands, {
      Section: (h, { id, eyebrow, title, highlight }, content) => {
        const [before = "", after = ""] = title.split(highlight);
        return h.section
          .class("chapter", "not-content")
          .attrs({ id, "aria-labelledby": `${id}-title` })
          .children(
            h.div
              .class("landing-wrap")
              .children(
                h.p.class("landing-kicker").children(eyebrow),
                h.h2
                  .class("landing-title")
                  .attr("id", `${id}-title`)
                  .children(before, h.span(highlight), after),
                content,
              ),
          );
      },
      Anatomy: (h) => Anatomy(h),
      Runs: (h) => Runs(h, options.runs),
      Compare: (h, _, content) => h.div.class("compare").children(content),
      Entries: (h) => Entries(h),
      Status: (h) => Status(h),
      Action: (h, { href, text }) =>
        h.a
          .class("landing-primary")
          .attr("href", href)
          .children(text, Icon(h, "arrow", 18)),
      Closing: (h) => Closing(h, options.install),
      Footer: (h) => Footer(h),
    }),
  });
