// @ts-check
// Expressive Code, which renders every code block of the site. It lives here rather than in
// `astro.config.mjs` so that the `<Code>` component (the landing page's programs) can read it.
import { pluginCollapsibleSections } from "@expressive-code/plugin-collapsible-sections";
import { defineEcConfig } from "@astrojs/starlight/expressive-code";

// `collapse={a-b}` fence meta folds boilerplate (imports, a layer built before the point of
// the example) behind a "N collapsed lines" toggle; the snippet gate
// (scripts/check-snippets.ts) still typechecks the whole fence. There is no type-on-hover:
// inferred types are written out as comments.
export default defineEcConfig({
  plugins: [pluginCollapsibleSections()],
  themes: ["github-dark-dimmed", "github-light"],
  // Shell fences would otherwise get a terminal frame (window dots and a title bar).
  defaultProps: { frame: "code", wrap: false },
  styleOverrides: {
    borderRadius: "var(--site-radius)",
    borderWidth: "1px",
    borderColor: "var(--site-border)",
    codeBackground: "var(--site-code-bg)",
    codeFontFamily: "var(--site-font-mono)",
    codeFontSize: "0.875rem",
    codeLineHeight: "1.4375rem",
    codePaddingBlock: "1.25rem",
    codePaddingInline: "clamp(0.875rem, 2vw, 1.25rem)",
    uiFontFamily: "var(--site-font-sans)",
    uiFontSize: "0.8125rem",
    focusBorder: "var(--site-accent)",
    scrollbarThumbColor: "var(--site-border-strong)",
    scrollbarThumbHoverColor: "var(--site-text-3)",
    frames: {
      frameBoxShadowCssValue: "none",
      editorBackground: "var(--site-code-bg)",
      terminalBackground: "var(--site-code-bg)",
      // A `title="file.ts"` renders as one flat file tab on the tab-bar surface.
      editorTabBarBackground: "var(--site-surface)",
      editorTabBarBorderColor: "var(--site-border)",
      editorTabBarBorderBottomColor: "var(--site-border)",
      editorActiveTabBackground: "transparent",
      editorActiveTabForeground: "var(--site-heading)",
      editorActiveTabBorderColor: "transparent",
      editorActiveTabIndicatorTopColor: "transparent",
      editorActiveTabIndicatorBottomColor: "transparent",
      editorTabBorderRadius: "0",
      editorTabsMarginInlineStart: "0",
      editorTabsMarginBlockStart: "0",
      terminalTitlebarBackground: "var(--site-surface)",
      terminalTitlebarForeground: "var(--site-heading)",
      terminalTitlebarBorderBottomColor: "var(--site-border)",
      terminalTitlebarDotsOpacity: "0",
      inlineButtonBackground: "var(--site-text-2)",
      inlineButtonForeground: "var(--site-text-2)",
      inlineButtonBorder: "var(--site-border-strong)",
      inlineButtonBorderOpacity: "1",
      inlineButtonBackgroundIdleOpacity: "0",
      inlineButtonBackgroundHoverOrFocusOpacity: "0.12",
      inlineButtonBackgroundActiveOpacity: "0.2",
      tooltipSuccessBackground: "var(--site-heading)",
      tooltipSuccessForeground: "var(--site-surface)",
    },
    textMarkers: {
      markBackground: "transparent",
      markBorderColor: "transparent",
      lineMarkerAccentWidth: "0",
    },
    collapsibleSections: {
      closedBackgroundColor: "var(--site-surface)",
      closedBorderColor: "var(--site-border)",
      closedBorderWidth: "1px",
      closedTextColor: "var(--site-text-2)",
      closedFontFamily: "var(--site-font-sans)",
      closedFontSize: "0.8125rem",
      closedLineHeight: "1.25rem",
      closedPaddingBlock: "0.375rem",
      closedMargin: "0.375rem 0",
      openBackgroundColorCollapsible: "transparent",
      openBorderColor: "transparent",
    },
  },
});
