// @ts-check
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import starlightLinksValidator from "starlight-links-validator";

import { policy } from "./policy.mjs";
import { oldAddresses } from "./redirects.mjs";
import { sidebar } from "./sidebar.mjs";
import { NPM_URL, REPO_URL, SITE_DESCRIPTION, SITE_TITLE, SITE_URL } from "./site.mjs";
import { tables } from "./tables.mjs";

// https://astro.build/config
export default defineConfig({
  // The site URL lives in site.mjs, with the repository and package links.
  site: SITE_URL,
  // `:where(.astro-…)`: a component's own style weighs nothing, and the sheets of `src/styles`
  // win over it. Astro's default weighs as much as a class.
  scopedStyleStrategy: "where",
  vite: {
    build: {
      // The live button of `WalletDemo` is one file of 600 kB, loaded when a reader asks for it.
      chunkSizeWarningLimit: 700,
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
    tables(),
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
      customCss: ["./src/styles/tokens.css", "./src/styles/theme.css"],
      components: {
        Hero: "./src/components/Hero.astro",
        Header: "./src/components/Header.astro",
        SiteTitle: "./src/components/SiteTitle.astro",
        Sidebar: "./src/components/Sidebar.astro",
        ThemeSelect: "./src/components/ThemeSelect.astro",
        PageTitle: "./src/components/PageTitle.astro",
        PageSidebar: "./src/components/PageSidebar.astro",
        MarkdownContent: "./src/components/MarkdownContent.astro",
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
    oldAddresses(),
    policy(),
  ],
});
