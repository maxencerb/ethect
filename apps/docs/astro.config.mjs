// @ts-check
import starlight from "@astrojs/starlight";
import { pluginCollapsibleSections } from "@expressive-code/plugin-collapsible-sections";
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
        // Landing-page hero (install line, agent prompt, facts strip); only `index.mdx` and the
        // 404 page use `template: splash` + `hero`, so no other page is affected.
        Hero: "./src/components/Hero.astro",
        // Top bar: text wordmark, search, section links, GitHub / npm, package version.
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
      // `collapse={a-b}` fence meta folds boilerplate (imports, a layer built before the point of
      // the example) behind a "N collapsed lines" toggle; the snippet gate
      // (scripts/check-snippets.ts) still typechecks the whole fence. There is no type-on-hover:
      // inferred types are written out as comments.
      expressiveCode: {
        plugins: [pluginCollapsibleSections()],
        themes: ["github-dark-dimmed", "github-light"],
        // Shell fences would otherwise get a terminal frame (window dots and a title bar).
        defaultProps: { frame: "code" },
        styleOverrides: {
          borderRadius: "var(--ethect-radius)",
          borderWidth: "1px",
          borderColor: "var(--ethect-border)",
          codeBackground: "var(--ethect-code-bg)",
          codeFontFamily: "var(--ethect-font-mono)",
          // 13px in the system monospace: an 88-column line, the width the pages' examples are
          // wrapped to, then fits the article column without scrolling.
          codeFontSize: "0.8125rem",
          codeLineHeight: "1.25rem",
          codePaddingBlock: "1.25rem",
          codePaddingInline: "1.25rem",
          uiFontFamily: "var(--ethect-font-sans)",
          uiFontSize: "0.8125rem",
          focusBorder: "var(--ethect-accent)",
          scrollbarThumbColor: "var(--ethect-border-strong)",
          scrollbarThumbHoverColor: "var(--ethect-text-3)",
          frames: {
            frameBoxShadowCssValue: "none",
            editorBackground: "var(--ethect-code-bg)",
            terminalBackground: "var(--ethect-code-bg)",
            // A `title="file.ts"` renders as one flat file tab on the tab-bar surface.
            editorTabBarBackground: "var(--ethect-surface)",
            editorTabBarBorderColor: "var(--ethect-border)",
            editorTabBarBorderBottomColor: "var(--ethect-border)",
            editorActiveTabBackground: "transparent",
            editorActiveTabForeground: "var(--ethect-heading)",
            editorActiveTabBorderColor: "transparent",
            editorActiveTabIndicatorTopColor: "transparent",
            editorActiveTabIndicatorBottomColor: "transparent",
            editorTabBorderRadius: "0",
            editorTabsMarginInlineStart: "0",
            editorTabsMarginBlockStart: "0",
            terminalTitlebarBackground: "var(--ethect-surface)",
            terminalTitlebarForeground: "var(--ethect-heading)",
            terminalTitlebarBorderBottomColor: "var(--ethect-border)",
            terminalTitlebarDotsOpacity: "0",
            inlineButtonBackground: "var(--ethect-text-2)",
            inlineButtonForeground: "var(--ethect-text-2)",
            inlineButtonBorder: "var(--ethect-border-strong)",
            inlineButtonBorderOpacity: "1",
            inlineButtonBackgroundIdleOpacity: "0",
            inlineButtonBackgroundHoverOrFocusOpacity: "0.12",
            inlineButtonBackgroundActiveOpacity: "0.2",
            tooltipSuccessBackground: "var(--ethect-heading)",
            tooltipSuccessForeground: "var(--ethect-surface)",
          },
          // `{5}` marks a focus line: theme.css dims the rest of the block instead of painting
          // the marked line, so the marker itself is invisible.
          textMarkers: {
            markBackground: "transparent",
            markBorderColor: "transparent",
            lineMarkerAccentWidth: "0",
          },
          collapsibleSections: {
            closedBackgroundColor: "var(--ethect-surface)",
            closedBorderColor: "var(--ethect-border)",
            closedBorderWidth: "1px",
            closedTextColor: "var(--ethect-text-2)",
            closedFontFamily: "var(--ethect-font-sans)",
            closedFontSize: "0.8125rem",
            closedLineHeight: "1.25rem",
            closedPaddingBlock: "0.375rem",
            closedMargin: "0.375rem 0",
            openBackgroundColorCollapsible: "transparent",
            openBorderColor: "transparent",
          },
        },
      },
      // `satteri` (the HTML parser behind Starlight's `<Tabs>` and `<Steps>`) is a direct
      // dependency of this app on purpose. It runs while pages are prerendered, and Vite can only
      // leave it out of the prerender bundle when it resolves from this folder: bun links each
      // workspace's own dependencies only. Bundled, its native binding is not found.
      plugins: [starlightLinksValidator()],
      sidebar,
    }),
  ],
});
