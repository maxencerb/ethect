// @ts-check
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import starlightLinksValidator from "starlight-links-validator";

import { sidebar } from "./sidebar.mjs";
import { NPM_URL, REPO_URL, SITE_DESCRIPTION, SITE_TITLE, SITE_URL } from "./site.mjs";

// https://astro.build/config
export default defineConfig({
  // The site URL lives in site.mjs, with the repository and package links.
  site: SITE_URL,
  vite: {
    build: {
      rollupOptions: {
        // Astro tags every content module with a "use astro:head-inject" directive that it
        // reads itself. Rolldown then warns, once per page, that a bundle may not preserve a
        // module-level directive: dozens of identical notices that bury any real warning.
        onwarn(warning, defaultHandler) {
          const expected =
            warning.code === "MODULE_LEVEL_DIRECTIVE" &&
            warning.message.includes("astro:head-inject");
          if (!expected) defaultHandler(warning);
        },
      },
    },
  },
  integrations: [
    starlight({
      title: SITE_TITLE,
      description: SITE_DESCRIPTION,
      favicon: "/favicon.svg",
      // The 404 page is src/pages/404.astro.
      disable404Route: true,
      social: [
        { icon: "github", label: "GitHub", href: REPO_URL },
        { icon: "npm", label: "npm", href: NPM_URL },
      ],
      editLink: { baseUrl: `${REPO_URL}/edit/main/apps/docs/` },
      // Order matters: the fonts and tokens must exist before theme.css maps them onto
      // Starlight's `--sl-*` variables. All of it is unlayered, so it wins over Starlight's own
      // `@layer starlight.*` rules whatever their specificity.
      customCss: [
        "@fontsource-variable/geist",
        "./src/styles/tokens.css",
        "./src/styles/theme.css",
      ],
      components: {
        // Landing-page hero (mark, install line, agent prompt, chain, facts strip); only `index.mdx` and the
        // 404 page use `template: splash` + `hero`, so no other page is affected.
        Hero: "./src/components/Hero.astro",
        // Top bar: wordmark (the mark and the name), search, section links, GitHub / npm, package version.
        Header: "./src/components/Header.astro",
        SiteTitle: "./src/components/SiteTitle.astro",
        // Sidebar tree plus a pinned footer (social icons, theme switch) on every viewport.
        Sidebar: "./src/components/Sidebar.astro",
        // Three-state segmented switch (light / dark / system) instead of a <select>.
        ThemeSelect: "./src/components/ThemeSelect.astro",
        // Title plus the "Copy page" / "View as Markdown" actions where no right column shows.
        PageTitle: "./src/components/PageTitle.astro",
        // "On this page" plus the same page actions in the right column.
        PageSidebar: "./src/components/PageSidebar.astro",
      },
      // Adds `<link rel="alternate" type="text/markdown">` to every page's head.
      routeMiddleware: "./src/route-data.ts",
      // Expressive Code (code blocks) is configured in `ec.config.mjs`: the landing page's
      // `<Code>` component reads it from there, as its options cannot be serialized here.

      // `satteri` (the HTML parser behind Starlight's `<Tabs>` and `<Steps>`) is a direct
      // dependency of this app on purpose. It runs while pages are prerendered, and Vite can only
      // leave it out of the prerender bundle when it resolves from this folder: bun links each
      // workspace's own dependencies only. Bundled, its native binding is not found.
      plugins: [starlightLinksValidator()],
      sidebar,
    }),
  ],
});
