/**
 * The site is an effect/ui app, rendered on the server in `vp dev` and prerendered to static
 * files in `vp build` (`src/entry.server.ts` lists the paths). The pages are Markdown, compiled
 * at build time by `build/markdown.ts`.
 */
import { plugin as effectUi } from "effect/ui/html/HtmlServerVite";
import { defineConfig } from "vite-plus";

import { markdown } from "./build/markdown.ts";
import { Frontmatter, Islands } from "./src/domain/Page.ts";

export default defineConfig(({ mode }) => ({
  plugins: [
    markdown({ islands: Islands, frontmatter: Frontmatter }),
    // Tests render and hydrate the app themselves (`test/hydration.test.ts`).
    mode === "test" ? [] : effectUi({ entry: "/src/entry.server.ts" }),
  ],
  test: { environment: "happy-dom" },
}));
