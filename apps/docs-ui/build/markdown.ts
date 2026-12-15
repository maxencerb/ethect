/**
 * The Vite plugin for the pages: `effect/ui`'s Markdown plugin, plus the tokens of every code
 * fence. A page module exports:
 *
 * - `default`: the document, as `Markdown.decodeDocument` reads it
 * - `frontmatter`: its frontmatter, checked against its schema
 * - `code`: the highlighted lines of each fence, in document order (`build/highlight.ts`)
 * - whatever `exports` adds for the page, such as its trace's data
 */
import type { Markdown } from "effect/ui/html";
import { MarkdownParser } from "effect/ui/html";
import { markdown as effectMarkdown } from "effect/ui/html/MarkdownVite";
import type { Plugin, ResolvedConfig } from "vite-plus";

import { codeBlocks } from "../src/domain/Document.ts";
import { slugOfFile } from "../src/domain/Page.ts";
import { highlight } from "./highlight.ts";

/** The frontmatter a page has, and the block islands it may hold. */
export type Schemas = Required<Pick<MarkdownParser.Options, "islands" | "frontmatter">>;

/** A page, as `exports` sees it. */
export interface Page {
  readonly slug: string;
  readonly document: Markdown.Document;
}

export interface Options {
  /** The schemas of the page at `slug`. */
  readonly schemas: (slug: string) => Schemas;
  /** More named exports for a page's module: each value is written as JSON. */
  readonly exports?: (page: Page) => Promise<Readonly<Record<string, unknown>>>;
}

export const markdown = ({ schemas, exports }: Options): Plugin => {
  let config: ResolvedConfig | undefined;
  let content = "";
  // One compiler per set of schemas, made when a page first needs it.
  const compilers = new Map<Schemas, ReturnType<typeof effectMarkdown>>();
  const compilerFor = (options: Schemas) => {
    let compile = compilers.get(options);
    if (compile === undefined) {
      compile = effectMarkdown(options);
      if (config !== undefined) compile.configResolved(config);
      compilers.set(options, compile);
    }
    return compile;
  };
  return {
    name: "ethect:markdown",
    configResolved(resolved) {
      config = resolved;
      content = `${resolved.root}/content/`;
      for (const compile of compilers.values()) compile.configResolved(resolved);
    },
    async transform(source, id) {
      if (!id.startsWith(content) || !id.endsWith(".md")) return;
      const slug = slugOfFile(id.slice(content.length));
      const options = schemas(slug);
      const compiled = compilerFor(options).transform(source, id);
      if (compiled === undefined) return;
      const { document } = MarkdownParser.parseMarkdownWithFrontmatter(source, options);
      const code = await Promise.all(
        codeBlocks(document).map((block) =>
          highlight(block.value, block.language._tag === "Some" ? block.language.value : undefined),
        ),
      );
      const named = { code, ...(await exports?.({ slug, document })) };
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
