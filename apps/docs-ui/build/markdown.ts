/**
 * The Vite plugin for the pages: `effect/ui`'s Markdown plugin, plus the tokens of every code
 * fence. A page module exports:
 *
 * - `default`: the document, as `Markdown.decodeDocument` reads it
 * - `frontmatter`: its title and description
 * - `code`: the highlighted lines of each fence, in document order (`build/highlight.ts`)
 */
import { MarkdownParser } from "effect/ui/html";
import { markdown as effectMarkdown } from "effect/ui/html/MarkdownVite";
import type { Plugin } from "vite-plus";

import { codeBlocks } from "../src/domain/Document.ts";
import { highlight } from "./highlight.ts";

/** One frontmatter schema for every page, and the block islands they may hold. */
export type Options = Required<Pick<MarkdownParser.Options, "islands" | "frontmatter">>;

export const markdown = (options: Options): Plugin => {
  const compile = effectMarkdown(options);
  return {
    name: "ethect:markdown",
    configResolved: (config) => compile.configResolved(config),
    async transform(source, id) {
      const compiled = compile.transform(source, id);
      if (compiled === undefined) return;
      const { document } = MarkdownParser.parseMarkdownWithFrontmatter(source, options);
      const code = await Promise.all(
        codeBlocks(document).map((block) =>
          highlight(block.value, block.language._tag === "Some" ? block.language.value : undefined),
        ),
      );
      return {
        code: `${compiled.code}\nexport const code = ${JSON.stringify(code)};\n`,
        map: null,
      };
    },
  };
};
