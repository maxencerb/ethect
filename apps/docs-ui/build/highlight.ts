/**
 * Syntax highlighting at build time. Shiki splits each code fence into tokens, and a token
 * keeps only its kind (`keyword`, `string`…): the colours are CSS variables, one set per theme,
 * in `src/styles/code.css`. Shiki never reaches the browser, and a page carries a few bytes per
 * token.
 */
import { createCssVariablesTheme, createHighlighter, type Highlighter } from "shiki";

import type { Lines, Token } from "../src/domain/Fence.ts";

const theme = createCssVariablesTheme({
  name: "ethect",
  variablePrefix: "--code-",
  fontStyle: false,
});

/** The languages the pages use, by the name a fence gives them. Any other is plain text. */
const languages: Readonly<Record<string, string>> = {
  ts: "typescript",
  tsx: "tsx",
  json: "json",
  sh: "shellscript",
  solidity: "solidity",
};

let highlighter: Promise<Highlighter> | undefined;

/** The tokens of one fence. */
export const highlight = async (code: string, language: string | undefined): Promise<Lines> => {
  const lang = language === undefined ? undefined : languages[language];
  if (lang === undefined) return code.split("\n").map((line) => [line]);
  highlighter ??= createHighlighter({ themes: [theme], langs: Object.values(languages) });
  const { tokens } = (await highlighter).codeToTokens(code, {
    lang: lang as never,
    theme: "ethect",
  });
  return tokens.map((line) =>
    line.map(({ content, color }): Token => {
      const kind = /--code-token-([a-z-]+)/.exec(color ?? "")?.[1];
      return kind === undefined ? content : [content, kind];
    }),
  );
};
