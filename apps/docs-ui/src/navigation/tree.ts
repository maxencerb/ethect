/**
 * What the shell reads from the navigation tree: the section a page is in, whether a group
 * holds it, and the pages before and after it.
 */
import { type Group, type Item, type Link, parts } from "./sidebar.ts";

export type Section = "Guides" | "Reference" | "JSON-RPC";

/** The section of a page, from the first segment of its slug. The landing page has none. */
export const sectionOf = (slug: string): Section | undefined => {
  switch (slug.split("/")[0]) {
    case "getting-started":
    case "guides":
    case "concepts":
      return "Guides";
    case "reference":
      return "Reference";
    case "rpc":
      return "JSON-RPC";
    default:
      return undefined;
  }
};

export const isGroup = (item: Item): item is Group => "items" in item;

/** Whether `item` is the page at `slug`, or a group with it somewhere inside. */
export const holds = (item: Item, slug: string): boolean =>
  isGroup(item) ? item.items.some((child) => holds(child, slug)) : item.slug === slug;

const links = (items: ReadonlyArray<Item>): ReadonlyArray<Link> =>
  items.flatMap((item) => (isGroup(item) ? links(item.items) : [item]));

/** Every page of the tree, in the order it is read. */
export const reading = links(parts.flatMap((part) => part.groups));

/** The pages read before and after the page at `slug`. */
export const neighbours = (slug: string) => {
  const index = reading.findIndex((link) => link.slug === slug);
  return index < 0 ? {} : { previous: reading[index - 1], next: reading[index + 1] };
};
