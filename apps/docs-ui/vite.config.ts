/**
 * The site is an effect/ui app, rendered on the server in `vp dev` and prerendered to static
 * files in `vp build` (`src/entry.server.ts` lists the paths). The pages are Markdown, compiled
 * at build time by `build/markdown.ts`.
 */
import { plugin as effectUi } from "effect/ui/html/HtmlServerVite";
import { defineConfig } from "vite-plus";

import { markdown } from "./build/markdown.ts";
import { islands } from "./src/domain/Document.ts";
import { Frontmatter, Islands } from "./src/domain/Page.ts";
import { traceFor } from "./src/motion/trace.ts";

export default defineConfig(({ mode }) => ({
  plugins: [
    markdown({
      islands: Islands,
      frontmatter: Frontmatter,
      // A page with a trace ships that trace's data, and no other page's.
      exports: ({ slug, document }) =>
        islands(document, "Trace").length > 0 ? { trace: traceFor(slug) } : {},
    }),
    // Tests render and hydrate the app themselves (`test/hydration.test.ts`).
    mode === "test" ? [] : effectUi({ entry: "/src/entry.server.ts" }),
  ],
  test: { environment: "happy-dom" },
}));
