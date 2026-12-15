/**
 * The documentation pages: every `content/**\/*.md` file, by its slug. `content/guides/ssr.md`
 * is the page `/guides/ssr`, and `content/reference/tx/index.md` the page `/reference/tx`.
 *
 * A page is loaded when it is first shown: each file is a chunk of its own, and this map holds
 * only how to load it.
 */
import type { Lines } from "#domain/Fence";
import { type Frontmatter, slugOfFile } from "#domain/Page";
import type { Trace } from "#motion/trace";

/** What `build/markdown.ts` compiles a page to. */
export interface PageModule {
  readonly default: unknown;
  readonly frontmatter: Frontmatter;
  readonly code: ReadonlyArray<Lines>;
  /** The page's execution trace, on a page with a `Trace` island. */
  readonly trace?: Trace;
}

const files = import.meta.glob<PageModule>("../content/**/*.md");

/** Every page, by slug. */
export const pages: ReadonlyMap<string, () => Promise<PageModule>> = new Map(
  Object.entries(files).map(([file, load]) => [slugOfFile(file.slice("../content/".length)), load]),
);
