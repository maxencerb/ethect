/**
 * The Vite plugin for the pages: `effect/ui`'s Markdown plugin, plus the tokens of every code
 * fence. A page module exports:
 *
 * - `default`: the document, as `Markdown.decodeDocument` reads it
 * - `frontmatter`: its title and description
 * - `code`: the highlighted lines of each fence, in document order (`build/highlight.ts`)
 * - whatever `exports` adds for the page, such as its trace's data
 */
import type { Markdown } from "effect/ui/html";
import { MarkdownParser } from "effect/ui/html";
import { markdown as effectMarkdown } from "effect/ui/html/MarkdownVite";
import type { Plugin } from "vite-plus";

import { codeBlocks } from "../src/domain/Document.ts";
import { slugOfFile } from "../src/domain/Page.ts";
import { highlight } from "./highlight.ts";

/** A page, as `exports` sees it. */
export interface Page {
  readonly slug: string;
  readonly document: Markdown.Document;
}

export interface Options extends Required<Pick<MarkdownParser.Options, "islands" | "frontmatter">> {
  /** More named exports for a page's module: each value is written as JSON. */
  readonly exports?: (page: Page) => Readonly<Record<string, unknown>>;
}

export const markdown = ({ exports, ...options }: Options): Plugin => {
  const compile = effectMarkdown(options);
  let content = "";
  return {
    name: "ethect:markdown",
    configResolved(config) {
      content = `${config.root}/content/`;
      return compile.configResolved(config);
    },
    async transform(source, id) {
      const compiled = compile.transform(source, id);
      if (compiled === undefined) return;
      const { document } = MarkdownParser.parseMarkdownWithFrontmatter(source, options);
      const code = await Promise.all(
        codeBlocks(document).map((block) =>
          highlight(block.value, block.language._tag === "Some" ? block.language.value : undefined),
        ),
      );
      const slug = id.startsWith(content) ? slugOfFile(id.slice(content.length)) : id;
      const named = { code, ...exports?.({ slug, document }) };
      return {
        code: [
          compiled.code,
          ...Object.entries(named).map(
            ([name, value]) => `export const ${name} = ${JSON.stringify(value)};`,
          ),
          "",
        ].join("\n"),
        map: null,
      };
    },
  };
};
