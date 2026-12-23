/**
 * The site is an effect/ui app, rendered on the server in `vp dev` and prerendered to static
 * files in `vp build` (`src/entry.server.ts` lists the paths). The pages are Markdown, compiled
 * at build time by `build/markdown.ts`.
 */
import { plugin as effectUi } from "effect/ui/html/HtmlServerVite";
import { defineConfig } from "vite-plus";

import { highlight } from "./build/highlight.ts";
import { markdown } from "./build/markdown.ts";
import { islands } from "./src/domain/Document.ts";
import { LandingFrontmatter, LandingIslands } from "./src/domain/Landing.ts";
import { Frontmatter, Islands } from "./src/domain/Page.ts";
import { transferCode } from "./src/landing/content.ts";
import { runs } from "./src/landing/runs.ts";
import { traceFor } from "./src/motion/trace.ts";

const docs = { islands: Islands, frontmatter: Frontmatter };
const landing = { islands: LandingIslands, frontmatter: LandingFrontmatter };

/** The landing page's programs, highlighted like its fences: the hero's, then each example's. */
const landingCode = async () => ({
  transfer: await highlight(transferCode, "ts"),
  runs: await Promise.all(runs.map((run) => highlight(run.code, "ts"))),
});

export default defineConfig(({ mode }) => ({
  plugins: [
    markdown({
      schemas: (slug) => (slug === "" ? landing : docs),
      // A page with a trace ships that trace's data, and no other page's.
      exports: async ({ slug, document }) =>
        slug === ""
          ? { landing: await landingCode() }
          : islands(document, "Trace").length > 0
            ? { trace: traceFor(slug) }
            : {},
    }),
    // Tests render and hydrate the app themselves (`test/hydration.test.ts`).
    mode === "test" ? [] : effectUi({ entry: "/src/entry.server.ts" }),
  ],
  test: { environment: "happy-dom" },
}));
