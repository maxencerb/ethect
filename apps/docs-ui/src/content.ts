/**
 * The pages: every `content/**\/*.md` file. `content/guides/ssr.md` is the page `/guides/ssr`,
 * `content/reference/tx/index.md` the page `/reference/tx`, and `content/index.md` the landing
 * page.
 *
 * A page is loaded when it is first shown: each file is a chunk of its own, and this module
 * holds only how to load it.
 */
import type { Lines } from "#domain/Fence";
import type { LandingFrontmatter } from "#domain/Landing";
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

/** What `build/markdown.ts` compiles the landing page to. */
export interface LandingModule {
  readonly default: unknown;
  readonly frontmatter: LandingFrontmatter;
  readonly code: ReadonlyArray<Lines>;
  /** The hero's program and each example's, highlighted. */
  readonly landing: {
    readonly transfer: Lines;
    readonly runs: ReadonlyArray<Lines>;
  };
}

const files = import.meta.glob<PageModule>(["../content/**/*.md", "!../content/index.md"]);

/** Every documentation page, by slug. */
export const pages: ReadonlyMap<string, () => Promise<PageModule>> = new Map(
  Object.entries(files).map(([file, load]) => [slugOfFile(file.slice("../content/".length)), load]),
);

/** The landing page. */
export const landing = import.meta.glob<LandingModule>("../content/index.md")[
  "../content/index.md"
]!;
