/**
 * A code fence, highlighted at build time (`build/highlight.ts`).
 *
 *     <figure class="code" data-language="ts">
 *       <figcaption>main.ts</figcaption>          the fence's `title`, when it has one
 *       <pre><code>
 *         <span class="line is-marked">…</span>  a line named in `{…}`
 *         <details>…</details>                   the lines of `collapse={a-b}`
 *       </code></pre>
 *       <button>Copy</button>
 *     </figure>
 *
 * Styles: `styles/code.css`.
 */
import type { Html, Markdown } from "effect/ui/html";

import { type Lines, parseFence, type Token } from "#domain/Fence";

export interface CodeOptions<M> {
  /** The highlighted lines; plain text when the fence has none. */
  readonly lines: Lines | undefined;
  /** Whether its title shows above it: a `Files` tab names it already. */
  readonly titled: boolean;
  /** Sent by the copy button. */
  readonly copy: M;
  /** Whether this fence was just copied. */
  readonly copied: boolean;
}

export const Code = <M>(h: Html.H<M>, block: Markdown.CodeBlock, options: CodeOptions<M>) => {
  const fence = parseFence(block.meta._tag === "Some" ? block.meta.value : "");
  const rendered = CodeLines(
    h,
    options.lines ?? block.value.split("\n").map((line) => [line]),
    fence.marked,
  );
  const { collapsed } = fence;
  const body =
    collapsed === undefined
      ? rendered
      : [
          ...rendered.slice(0, collapsed.from - 1),
          h.details
            .class("fold")
            .children(
              h.summary(`${collapsed.to - collapsed.from + 1} collapsed lines`),
              rendered.slice(collapsed.from - 1, collapsed.to),
            ),
          ...rendered.slice(collapsed.to),
        ];
  return h.figure
    .class("code")
    .attr("data-language", block.language._tag === "Some" ? block.language.value : "text")
    .children(
      options.titled && fence.title !== undefined && h.figcaption(fence.title),
      h.pre(h.code(body)),
      h.button
        .class("copy")
        .attr("aria-label", "Copy to clipboard")
        .on("click", options.copy)
        .children(options.copied ? "Copied" : "Copy"),
    );
};

/** Highlighted lines, a `span.line` each: what goes in a `<pre><code>`. */
export const CodeLines = <M>(h: Html.H<M>, lines: Lines, marked: ReadonlySet<number> = new Set()) =>
  lines.map((tokens, index) =>
    h.span.class("line", marked.has(index + 1) && "is-marked").children(
      tokens.map((token) => Token(h, token)),
      "\n",
    ),
  );

const Token = <M>(h: Html.H<M>, token: Token) =>
  typeof token === "string" ? token : h.span.class(`t-${token[1]}`).children(token[0]);
