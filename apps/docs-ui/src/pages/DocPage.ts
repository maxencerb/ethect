/**
 * A documentation page: its article, and the outline of its headings beside it.
 *
 * Each page is a component of its own, made from its compiled Markdown module when the module
 * loads (`App.ts` loads it with `Component.lazy`): the page's content is in its chunk only.
 * Its state is what the reader did on it: the tab picked in each `Files`, the fence copied.
 */
import { Duration, Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html, Markdown } from "effect/ui/html";

import { Article } from "#components/Article";
import { Outline } from "#components/Outline";
import { Seo } from "#components/Seo";
import { PageHeading } from "#components/shell/PageHeading";
import { Pagination } from "#components/shell/Pagination";
import type { PageModule } from "#content";
import { codeBlocks, outline } from "#domain/Document";
import { pageHref } from "#routes";

export const DocPageMessage = UiSchema.TaggedEnum({
  SelectedTab: { files: Schema.Number, tab: Schema.Number },
  ClickedCopy: { block: Schema.Number },
  Settled: { block: Schema.Number },
});

/**
 * Writes a fence's text to the clipboard, and after a moment says so: the button reads
 * "Copied" until then. A refused write is not reported.
 */
const CopyText = Command.make(
  "CopyText",
  { args: { text: Schema.String, block: Schema.Number } },
  ({ text, block }) =>
    Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
      Effect.ignore,
      Effect.andThen(Effect.sleep(Duration.millis(1600))),
      Effect.as(DocPageMessage.Settled({ block })),
    ),
);

/** The page of one Markdown module, the page at `slug`. */
export const docPage = (module: PageModule, slug: string) => {
  const document = Markdown.decodeDocument(module.default);
  const fences = codeBlocks(document);
  const headings = outline(document);
  const { title, description } = module.frontmatter;
  return Html.component({
    name: "DocPage",
    model: Schema.Struct({
      tabs: Schema.Record(Schema.String, Schema.Number),
      copied: Schema.NullOr(Schema.Number),
    }),
    message: DocPageMessage,
  }).make({
    init: () => ({ tabs: {}, copied: null }),
    update: {
      SelectedTab: ($, { files, tab }) => $.evolve({ tabs: (tabs) => ({ ...tabs, [files]: tab }) }),
      ClickedCopy: ($, { block }) =>
        $.evolve({ copied: () => block }).run(
          CopyText.make({ text: fences[block]?.value ?? "", block }),
        ),
      Settled: ($, { block }) =>
        $.evolve({ copied: (copied) => (copied === block ? null : copied) }),
    },
    head: () => Seo({ title, description, path: pageHref(slug) }),
    view: (h, model) =>
      h.div.class("doc").children(
        h.article.class("doc-article").children(
          PageHeading(h, { slug, title }),
          Article(h, {
            slug,
            document,
            code: module.code,
            trace: module.trace,
            tabs: model.tabs,
            selectTab: (files, tab) => DocPageMessage.SelectedTab({ files, tab }),
            copied: model.copied,
            copy: (block) => DocPageMessage.ClickedCopy({ block }),
          }),
          Pagination(h, slug),
        ),
        Outline(h, headings),
      ),
  });
};
