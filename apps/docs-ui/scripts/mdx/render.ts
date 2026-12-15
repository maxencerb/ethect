/**
 * Writes the lines of an MDX page (`lex.ts`) as the Markdown of the new site.
 *
 * Tags become islands. A container is opened with more colons than any container inside it,
 * since a closing `:::` closes every island opened with as many colons or fewer:
 *
 *     :::::Requests            height 3
 *     ::::Phase{when="…"}      height 2
 *     :::Case{when="…"}        height 1
 *     ::Request{to="node"}     a leaf
 *     :::
 *     ::::
 *     :::::
 *
 * Starlight's tabs become a `Files` island, each tab's label the title of its fence, and a
 * `<details>` a `Details` island titled by its `<summary>`.
 */
import { Data } from "effect";

import { type Attributes, Item } from "./lex.ts";

/** A page that does not nest: a tag closed that was not open, or one left open. */
export class NestingError extends Data.TaggedError("NestingError")<{ readonly message: string }> {}

interface Container {
  readonly name: string;
  readonly attributes: Attributes;
  readonly children: Array<Node>;
}
type Node = Container | Item;

const isContainer = (node: Node): node is Container => !("_tag" in node);

/** Builds the tree of containers from the lines of a page. */
export const tree = (items: ReadonlyArray<Item>): ReadonlyArray<Node> | NestingError => {
  const root: Container = { name: "", attributes: [], children: [] };
  const stack = [root];
  for (const item of items) {
    const top = stack.at(-1) ?? root;
    if (item._tag === "Open") {
      const container: Container = { name: item.name, attributes: item.attributes, children: [] };
      top.children.push(container);
      stack.push(container);
    } else if (item._tag === "Close") {
      const closes =
        item.name === "Aside"
          ? top.name === "Note" || top.name === "Caution"
          : top.name === item.name;
      if (!closes || stack.length === 1)
        return new NestingError({ message: `</${item.name}> closes <${top.name}>` });
      stack.pop();
    } else if (item._tag !== "Drop") {
      top.children.push(item);
    }
  }
  if (stack.length > 1)
    return new NestingError({ message: `<${stack.at(-1)?.name}> is never closed` });
  return root.children.map(simplify);
};

/** The text of a line of Markdown, or `undefined` for anything else. */
const lineText = (node: Node): string | undefined =>
  !isContainer(node) && node._tag === "Line" ? node.text : undefined;

/** The attributes of a leaf named `name`, or `undefined` for anything else. */
const leafAttributes = (node: Node, name: string): Attributes | undefined =>
  !isContainer(node) && node._tag === "Leaf" && node.name === name ? node.attributes : undefined;

/** Folds what the new syntax says in fewer lines: a case of text, a summary, tabs. */
const simplify = (node: Node): Node => {
  if (!isContainer(node)) return node;
  const children = node.children.map(simplify);
  if (node.name === "Case" && children.every((child) => lineText(child) !== undefined)) {
    const text = children
      .map((child) => lineText(child)?.trim())
      .join(" ")
      .trim();
    return Item.Leaf({
      name: "Case",
      attributes: text === "" ? node.attributes : [...node.attributes, ["note", text]],
    });
  }
  if (node.name === "Details") {
    const summary = children.find((child) => leafAttributes(child, "Summary") !== undefined);
    const title = summary === undefined ? [] : (leafAttributes(summary, "Summary") ?? []);
    return {
      name: "Details",
      attributes: title.map(([, value]) => ["summary", value] as const),
      children: children.filter((child) => child !== summary),
    };
  }
  if (node.name === "Files") {
    return {
      name: "Files",
      attributes: [],
      children: children.flatMap((child) =>
        isContainer(child) && child.name === "Tab" ? titled(child) : [child],
      ),
    };
  }
  return { name: node.name, attributes: node.attributes, children };
};

/** A tab's fence, its opening line given the tab's label as `title`. */
const titled = (tab: Container): ReadonlyArray<Node> => {
  const label = tab.attributes.find(([name]) => name === "label")?.[1] ?? "";
  let opened = false;
  return tab.children.map((child) => {
    if (isContainer(child) || child._tag !== "Line") return child;
    const fence = /^\s*```(\S*)(.*)$/.exec(child.text);
    const text =
      fence !== null && !opened
        ? `\`\`\`${fence[1]} title="${label}"${fence[2]}`
        : child.text.replace(/^ {4}/, "");
    if (fence !== null) opened = !opened;
    return Item.Line({ text });
  });
};

const height = (node: Node): number =>
  isContainer(node) ? 1 + Math.max(0, ...node.children.map(height)) : 0;

/** An attribute list: `{to="node" note="it&quot;s"}`. */
const braces = (attributes: Attributes): string =>
  attributes.length === 0
    ? ""
    : `{${attributes.map(([name, value]) => (value === undefined ? name : `${name}="${value.replaceAll('"', "&quot;")}"`)).join(" ")}}`;

/** The Markdown of a tree. */
export const render = (nodes: ReadonlyArray<Node>): ReadonlyArray<string> =>
  nodes.flatMap((node): ReadonlyArray<string> => {
    if (isContainer(node)) {
      const fence = ":".repeat(2 + height(node));
      return [`${fence}${node.name}${braces(node.attributes)}`, ...render(node.children), fence];
    }
    switch (node._tag) {
      case "Leaf":
        return [`::${node.name}${braces(node.attributes)}`];
      case "Line":
        return [node.text];
      default:
        return [];
    }
  });
