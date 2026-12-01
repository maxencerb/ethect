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
});
