/**
 * Reads an MDX page of the Astro site line by line: what each line opens, closes or is.
 *
 * The pages use a small set of tags, each on a line of its own, so a line is enough to know:
 *
 *     <Requests>                          opens Requests
 *     <Phase when="…">                    opens Phase
 *     <Request to="node" method="…" />    a leaf Request
 *     <Request to="node">text</Request>   a leaf Request, its text as `note`
 *     </Phase>                            closes Phase
 *     :::note[Title]                      opens Note, titled
 *
 * Anything else is a line of Markdown, kept as it is. Code fences are kept whole.
 */
import { Data } from "effect";

/** A line of the page, read. */
export type Item = Data.TaggedEnum<{
  Open: { readonly name: string; readonly attributes: Attributes };
  Close: { readonly name: string };
  Leaf: { readonly name: string; readonly attributes: Attributes };
  Line: { readonly text: string };
  /** A line dropped from the output: an MDX `import`. */
  Drop: {};
}>;
export const Item = Data.taggedEnum<Item>();

export type Attributes = ReadonlyArray<readonly [name: string, value: string | undefined]>;

/** A line the lexer cannot read: a tag it does not know, or a malformed one. */
export class LexError extends Data.TaggedError("LexError")<{
  readonly line: number;
  readonly text: string;
}> {}

/** The tags of the Astro site, by the name of the island each becomes. */
const renamed: Readonly<Record<string, string>> = {
  details: "Details",
  span: "Anchor",
  Tabs: "Files",
  TabItem: "Tab",
};

/** Tags that only hold text: their text becomes the `note` attribute of a leaf. */
const textTags = new Set(["Request", "Case"]);

const attributePattern = /([a-zA-Z]+)(?:=(?:"([^"]*)"|'([^']*)'))?/g;

const attributes = (source: string): Attributes =>
  [...source.matchAll(attributePattern)].map(([, name = "", double, single]) => [
    name,
    double ?? single,
  ]);

const island = (tag: string): string => renamed[tag] ?? tag;

/** Reads one line, outside a code fence. */
export const lexLine = (text: string, line: number): Item | LexError => {
  const trimmed = text.trim();
  if (/^import .* from ['"][^'"]+['"];?$/.test(trimmed)) return Item.Drop();

  const aside = /^:::(note|caution)(?:\[(.*)\])?$/.exec(trimmed);
  if (aside !== null) {
    const name = aside[1] === "note" ? "Note" : "Caution";
    return Item.Open({ name, attributes: aside[2] === undefined ? [] : [["title", aside[2]]] });
  }
  if (trimmed === ":::") return Item.Close({ name: "Aside" });

  const summary = /^<summary>(.*)<\/summary>$/.exec(trimmed);
  if (summary !== null) return Item.Leaf({ name: "Summary", attributes: [["text", summary[1]]] });

  const tag = /^<(\/?)([A-Za-z]+)((?:\s+[a-zA-Z]+(?:=(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>(.*)$/.exec(
    trimmed,
  );
  if (tag === null)
    return /^<\/?[A-Za-z]/.test(trimmed) ? new LexError({ line, text }) : Item.Line({ text });

  const [, closing, name = "", source = "", selfClosing, rest = ""] = tag;
  if (closing === "/") return Item.Close({ name: island(name) });
  const read = attributes(source);
  if (selfClosing === "/") return Item.Leaf({ name: island(name), attributes: read });
  if (rest !== "") {
    const inner = new RegExp(`^(.*)</${name}>$`).exec(rest);
    if (inner === null || !textTags.has(name)) return new LexError({ line, text });
    return Item.Leaf({ name, attributes: [...read, ["note", inner[1]]] });
  }
  return Item.Open({ name: island(name), attributes: read });
};
