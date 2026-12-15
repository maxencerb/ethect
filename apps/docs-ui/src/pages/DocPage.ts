/**
 * A documentation page: its article, and the outline of its headings beside it.
 *
 * Each page is a component of its own, made from its compiled Markdown module when the module
 * loads (`App.ts` loads it with `Component.lazy`): the page's content is in its chunk only.
 * Its state is what the reader did on it: the tab picked in each `Files`, the fence copied.
 */
import { Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html, Markdown } from "effect/ui/html";

import { Article } from "#components/Article";
import { Outline } from "#components/Outline";
import { Seo } from "#components/Seo";
import type { PageModule } from "#content";
import { codeBlocks, outline } from "#domain/Document";

export const DocPageMessage = UiSchema.TaggedEnum({
  SelectedTab: { files: Schema.Number, tab: Schema.Number },
  ClickedCopy: { block: Schema.Number },
});

/** Writes a fence's text to the clipboard. A refused write leaves the button as it was. */
const CopyText = Command.make("CopyText", { args: { text: Schema.String } }, ({ text }) =>
  Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(Effect.ignore),
);

/** The page of one Markdown module, at `path`. */
export const docPage = (module: PageModule, path: string) => {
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
          CopyText.make({ text: fences[block]?.value ?? "" }).pipe(Command.asNoop),
        ),
    },
    head: () => Seo({ title, description, path }),
    view: (h, model) =>
      h.div.class("doc").children(
        h.article.class("doc-article").children(
          h.header
            .class("doc-header")
            .children(h.h1(title), h.p.class("doc-lead").children(description)),
          Article(h, {
            document,
            code: module.code,
            tabs: model.tabs,
            selectTab: (files, tab) => DocPageMessage.SelectedTab({ files, tab }),
            copied: model.copied,
            copy: (block) => DocPageMessage.ClickedCopy({ block }),
          }),
        ),
        Outline(h, headings),
      ),
  });
};
