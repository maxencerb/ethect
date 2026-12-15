/**
 * The files of one example as one block, with a tab per file.
 *
 *     :::Files
 *     ```ts title="deposits.ts"
 *     …
 *     ```
 *     ```ts title="main.ts"
 *     …
 *     ```
 *     :::
 *
 * Each fence's `title` names its tab. The first fence is the tab that shows, so it is the file
 * the page is about. Every panel is in the HTML; the others are `hidden`.
 */
import type { Html, Markdown } from "effect/ui/html";

export interface FilesOptions<M, R> {
  /** The name of each tab: the `title` of each fence. */
  readonly titles: ReadonlyArray<string>;
  /** The fences, rendered, in the same order. */
  readonly panels: Markdown.InlineContent<M, R>;
  /** The tab that shows. */
  readonly active: number;
  /** Sent when a tab is picked. */
  readonly select: (tab: number) => M;
  /** Keeps the ids of two `Files` of a page apart. */
  readonly occurrence: number;
}

export const Files = <M, R>(h: Html.H<M>, options: FilesOptions<M, R>) => {
  const id = (tab: number) => `files-${options.occurrence}-${tab}`;
  return h.div.class("files not-content").children(
    h.div.attr("role", "tablist").children(
      options.titles.map((title, tab) =>
        h.button
          .attrs({
            role: "tab",
            id: `${id(tab)}-tab`,
            "aria-selected": `${tab === options.active}`,
            "aria-controls": id(tab),
            tabindex: tab === options.active ? "0" : "-1",
          })
          .on("click", options.select(tab))
          .children(title),
      ),
    ),
    options.panels.map((panel, tab) =>
      h.div
        .attrs({
          role: "tabpanel",
          id: id(tab),
          "aria-labelledby": `${id(tab)}-tab`,
          hidden: tab === options.active ? undefined : "",
        })
        .children(panel),
    ),
  );
};
