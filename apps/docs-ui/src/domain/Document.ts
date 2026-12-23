/**
 * Reading a page's Markdown document as data: its code fences and islands in document order,
 * the plain text of a node, and the outline of its headings.
 *
 * `Markdown.view` numbers code blocks and islands in the same order, depth first: the n-th
 * code fence found here is the one its `CodeBlock` view receives as occurrence n.
 */
import type { Markdown } from "effect/ui/html";

type Node = Markdown.Block | Markdown.Inline;

/** Every node of a document, depth first, in document order. */
export function* nodes(blocks: ReadonlyArray<Node>): Generator<Node> {
  for (const node of blocks) {
    yield node;
    yield* nodes(children(node));
  }
}

const children = (node: Node): ReadonlyArray<Node> => {
  switch (node._tag) {
    case "Island":
      return node.blocks;
    case "List":
      return node.items.flatMap((item) => item.blocks);
    case "Blockquote":
      return node.blocks;
    case "Table":
      return [node.headerRow, ...node.bodyRows].flatMap((row) =>
        row.cells.flatMap((cell) => cell.content),
      );
    case "Heading":
    case "Paragraph":
    case "Emphasis":
    case "Strong":
    case "Strikethrough":
    case "Link":
    case "InlineIsland":
      return node.content;
    default:
      return [];
  }
};

/** The code fences of a document, in the order `Markdown.view` numbers them. */
export const codeBlocks = (document: Markdown.Document): ReadonlyArray<Markdown.CodeBlock> =>
  [...nodes(document.blocks)].filter((node) => node._tag === "CodeBlock");

/** The block islands named `name`, in the order `Markdown.view` numbers them. */
export const islands = (
  document: Markdown.Document,
  name: string,
): ReadonlyArray<Markdown.Island> =>
  [...nodes(document.blocks)].flatMap((node) =>
    node._tag === "Island" && node.name === name ? [node] : [],
  );

/** The text of a node, without its formatting. */
export const text = (node: Node): string => {
  switch (node._tag) {
    case "Text":
    case "InlineCode":
      return node.value;
    case "HardBreak":
      return " ";
    default:
      return children(node).map(text).join("");
  }
};

/** A heading's anchor: its text in lower case, words joined by hyphens, as GitHub writes it. */
export const slugify = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");

/** One entry of a page's outline. */
export interface OutlineEntry {
  readonly depth: 2 | 3;
  readonly text: string;
  readonly id: string;
}

/**
 * The `##` and `###` headings at the top level of a document, with the ids their views give
 * them. Two headings with the same text get `-1`, `-2`… after the first, as on GitHub.
 */
export const outline = (document: Markdown.Document): ReadonlyArray<OutlineEntry> => {
  const ids = anchors(document);
  return document.blocks.flatMap((block) =>
    block._tag === "Heading" && (block.level === 2 || block.level === 3)
      ? [{ depth: block.level, text: text(block), id: ids.get(block) ?? "" }]
      : [],
  );
};

const cache = new WeakMap<Markdown.Document, Map<Markdown.Heading, string>>();

/** The id of every heading of a document, unique within it. */
export const anchors = (document: Markdown.Document): ReadonlyMap<Markdown.Heading, string> => {
  const known = cache.get(document);
  if (known !== undefined) return known;
  const seen = new Map<string, number>();
  const ids = new Map<Markdown.Heading, string>();
  for (const node of nodes(document.blocks)) {
    if (node._tag !== "Heading") continue;
    const base = slugify(text(node));
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    ids.set(node, count === 0 ? base : `${base}-${count}`);
  }
  cache.set(document, ids);
  return ids;
};
