/**
 * A page's Markdown, rendered: `Markdown.view` with the site's views for headings and code, and
 * a view for each island of `domain/Page.ts`.
 *
 * Code fences and islands are numbered in document order, the order `build/markdown.ts`
 * highlighted them in, so fence n takes the n-th highlighted lines.
 */
import { type Html, Markdown } from "effect/ui/html";

import { anchors, islands } from "#domain/Document";
import { type Lines, parseFence } from "#domain/Fence";
import { Islands } from "#domain/Page";
import type { Trace as TraceData } from "#motion/trace";
import { IndexerPages } from "./diagrams/IndexerPages.ts";
import { MergedReads } from "./diagrams/MergedReads.ts";
import { NonceLock } from "./diagrams/NonceLock.ts";
import { SendPlan } from "./diagrams/SendPlan.ts";
import { ThreeLayers } from "./diagrams/ThreeLayers.ts";
import { TwoServices } from "./diagrams/TwoServices.ts";
import { Aside } from "./markdown/Aside.ts";
import { Code } from "./markdown/Code.ts";
import { Files } from "./markdown/Files.ts";
import { Heading } from "./markdown/Heading.ts";
import { Portfolio } from "./motion/Portfolio.ts";
import { Trace } from "./motion/Trace.ts";
import { Case } from "./requests/Case.ts";
import { Request } from "./requests/Request.ts";
import { Phase, Requests } from "./requests/Requests.ts";

export interface ArticleOptions<M> {
  readonly slug: string;
  readonly document: Markdown.Document;
  readonly code: ReadonlyArray<Lines>;
  /** The page's execution trace, which its `Trace` island plays. */
  readonly trace: TraceData | undefined;
  /** The tab that shows in each `Files` island, by occurrence. */
  readonly tabs: Readonly<Record<number, number>>;
  readonly selectTab: (files: number, tab: number) => M;
  /** The fence just copied, if any. */
  readonly copied: number | null;
  readonly copy: (block: number) => M;
}

export const Article = <M>(h: Html.H<M>, options: ArticleOptions<M>) => {
  const { document } = options;
  const ids = anchors(document);
  // A `Files` island names its tabs after its fences, which then show no title of their own.
  const files = islands(document, "Files").map((island) =>
    island.blocks.flatMap((block) => (block._tag === "CodeBlock" ? [block] : [])),
  );
  const tabbed = new Set(files.flat());
  return Markdown.view(h, document, {
    views: {
      Heading: (h, heading, content) => Heading(h, heading.level, ids.get(heading) ?? "", content),
      CodeBlock: (h, block, index) =>
        Code(h, block, {
          lines: options.code[index],
          titled: !tabbed.has(block),
          copy: options.copy(index),
          copied: options.copied === index,
        }),
      Table: (h, _, head, rows) =>
        h.div.class("table").children(h.table(h.thead(head), h.tbody(rows))),
    },
    islands: Markdown.islandsFor(Islands, {
      Requests: (h, attributes, rows) => Requests(h, attributes, rows),
      Phase: (h, attributes, rows) => Phase(h, attributes, rows),
      Request: (h, attributes) => Request(h, attributes),
      Case: (h, attributes, rows) => Case(h, attributes, rows),
      Files: (h, _, panels, occurrence) =>
        Files(h, {
          titles: (files[occurrence] ?? []).map(
            (block) => parseFence(block.meta._tag === "Some" ? block.meta.value : "").title ?? "",
          ),
          panels,
          occurrence,
          active: options.tabs[occurrence] ?? 0,
          select: (tab) => options.selectTab(occurrence, tab),
        }),
      Note: (h, { title }, content) => Aside(h, "note", title, content),
      Caution: (h, { title }, content) => Aside(h, "caution", title, content),
      Details: (h, { summary }, content) =>
        h.details.class("details").children(h.summary(summary), content),
      Anchor: (h, { id }) => h.span.attr("id", id),
      // The build gives every page with this island its trace (`vite.config.ts`).
      Trace: (h) => (options.trace === undefined ? h.div : Trace(h, options.slug, options.trace)),
      IndexerPages: (h) => IndexerPages(h),
      MergedReads: (h) => MergedReads(h),
      NonceLock: (h) => NonceLock(h),
      SendPlan: (h) => SendPlan(h),
      ThreeLayers: (h) => ThreeLayers(h),
      TwoServices: (h) => TwoServices(h),
      Portfolio: (h) => Portfolio(h),
    }),
  }).class("content");
};
