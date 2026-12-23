/**
 * One MDX page of the Astro site, as the Markdown of the new site: tags become islands
 * (`lex.ts`, `render.ts`), and internal links lose their trailing slash, as the new site's URLs
 * have none (`/guides/ssr/#setup` is `/guides/ssr#setup`).
 */
import { Effect } from "effect";

import { Item, LexError, lexLine } from "./lex.ts";
import { NestingError, render, tree } from "./render.ts";

/** An internal link's path, without its trailing slash. */
const unslash = (text: string): string =>
  text.replace(/\]\((\/[^)\s#]*?)\/(#[^)\s]*)?\)/g, "]($1$2)");

export const convert = Effect.fnUntraced(function* (source: string) {
  const [, frontmatter = "", body = ""] = /^(---\n[\s\S]*?\n---\n)([\s\S]*)$/.exec(source) ?? [];
  const items: Array<Item> = [];
  let fence: string | undefined;
  for (const [index, text] of body.split("\n").entries()) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(text)?.[1];
    if (fence !== undefined) {
      if (marker !== undefined && marker.startsWith(fence)) fence = undefined;
      items.push(Item.Line({ text }));
    } else if (marker !== undefined) {
      fence = marker;
      items.push(Item.Line({ text }));
    } else {
      const item = lexLine(text, index + 1);
      if (item instanceof LexError) return yield* item;
      items.push(item._tag === "Line" ? Item.Line({ text: unslash(item.text) }) : item);
    }
  }
  const nodes = tree(items);
  if (nodes instanceof NestingError) return yield* nodes;
  return `${frontmatter}${render(nodes).join("\n").replace(/^\n+/, "\n")}`;
});
