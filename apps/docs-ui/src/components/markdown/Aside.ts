/**
 * An aside: a note, or a caution.
 *
 *     :::Note
 *     Only the node of your `Transport` is asked.
 *     :::
 *
 *     :::Caution{title="A key in a browser"}
 *     …
 *     :::
 */
import type { Html, Markdown } from "effect/ui/html";

export type Tone = "note" | "caution";

const titles: Readonly<Record<Tone, string>> = { note: "Note", caution: "Caution" };

export const Aside = <M, R>(
  h: Html.H<M>,
  tone: Tone,
  title: string | undefined,
  content: Markdown.InlineContent<M, R>,
) =>
  h.aside
    .class("aside", `is-${tone}`)
    .attr("aria-label", title ?? titles[tone])
    .children(
      h.p.class("aside-title").children(title ?? titles[tone]),
      h.div.class("aside-body").children(content),
    );
