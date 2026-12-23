/**
 * "Copy page" and "View as Markdown": both act on the page's Markdown twin, `/<slug>.md`, which
 * the build writes beside each page.
 */
import { Duration, Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { Icon } from "#components/Icon";

const PageActionsMessage = UiSchema.TaggedEnum({
  ClickedCopy: {},
  Copied: { ok: Schema.Boolean },
  Settled: {},
});

/** How long "Copied" stays before the label comes back. */
const FLASH = Duration.millis(1600);

const fetchText = (href: string) =>
  fetch(href).then((response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.text();
  });

/**
 * Writes the twin to the clipboard. Safari only allows a write inside the click's own task,
 * which the fetch outlives: a `ClipboardItem` takes the pending text and keeps the click valid.
 */
const CopyMarkdown = Command.make("CopyMarkdown", { args: { href: Schema.String } }, ({ href }) =>
  Effect.tryPromise(() => {
    const text = fetchText(href);
    if (typeof ClipboardItem === "undefined")
      return text.then((t) => navigator.clipboard.writeText(t));
    const blob = text.then((t) => new Blob([t], { type: "text/plain" }));
    return navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
  }).pipe(
    Effect.match({
      onSuccess: () => PageActionsMessage.Copied({ ok: true }),
      onFailure: () => PageActionsMessage.Copied({ ok: false }),
    }),
  ),
);

const Settle = Command.make("Settle", {}, () =>
  Effect.sleep(FLASH).pipe(Effect.as(PageActionsMessage.Settled())),
);

const labels = { idle: "Copy page", copied: "Copied", failed: "Copy failed" } as const;

export const PageActions = Html.component({
  name: "PageActions",
  props: Schema.Struct({ markdown: Schema.String }),
  model: Schema.Struct({ status: Schema.Literals(["idle", "copied", "failed"]) }),
  message: PageActionsMessage,
}).make({
  init: () => ({ status: "idle" as const }),
  update: {
    ClickedCopy: ($) => $.run(CopyMarkdown.make({ href: $.props.markdown })),
    Copied: ($, { ok }) =>
      $.evolve({ status: () => (ok ? "copied" : "failed") }).run(Settle.make()),
    Settled: ($) => $.evolve({ status: () => "idle" }),
  },
  view: (h, { status }) =>
    h.div.class("page-actions").children(
      h.button
        .class("copy-page", status === "copied" && "is-copied")
        .attr("type", "button")
        .on("click", PageActionsMessage.ClickedCopy())
        .children(
          Icon(h, status === "copied" ? "check" : "copy", 16),
          h.span.attr("aria-live", "polite").children(labels[status]),
        ),
      // `external`: the twin is a file, not a page the router can show.
      h.a
        .attrs({ href: h.props.markdown, rel: "external" })
        .children(Icon(h, "code", 16), "View as Markdown"),
    ),
});
