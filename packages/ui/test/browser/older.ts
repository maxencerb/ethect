/*
 * A browser of the summer of 2023: Safari 16.6, Chrome 113 or Firefox 117. The phone of somebody that gets
 * no new version stays there.
 */

/** A file as such a browser reads it: it passes over the styles that it does not know. */
export const asRead = (file: string): string =>
  file
    .replaceAll(/@supports \(color: ?light-dark\(/g, "@supports (color:of-2024(")
    .replaceAll(":popover-open", ":of-2023");

/** Runs in a page before its scripts, and takes what came later. */
export const older = (): void => {
  const drop = (from: object | undefined, ...names: ReadonlyArray<string>) => {
    for (const name of names) if (from !== undefined) Reflect.deleteProperty(from, name);
  };
  drop(Element.prototype, "checkVisibility", "getHTML", "moveBefore", "setHTMLUnsafe");
  drop(HTMLElement.prototype, "hidePopover", "popover", "showPopover", "togglePopover");
  drop(HTMLDialogElement.prototype, "closedBy", "requestClose");
  drop(Document.prototype, "startViewTransition");
  drop(URL, "canParse", "parse");
  drop(AbortSignal, "any");
  drop(Array, "fromAsync");
  drop(Error, "isError");
  drop(Map, "groupBy");
  drop(Map.prototype, "getOrInsert", "getOrInsertComputed");
  drop(Object, "groupBy");
  drop(Promise, "try", "withResolvers");
  drop(RegExp, "escape");
  const { prototype: set } = Set;
  drop(set, "difference", "intersection", "symmetricDifference", "union");
  drop(set, "isDisjointFrom", "isSubsetOf", "isSupersetOf");
  drop(Uint8Array, "fromBase64", "fromHex");
  drop(Uint8Array.prototype, "setFromBase64", "setFromHex", "toBase64", "toHex");
  const iterator = Object.getPrototypeOf(Object.getPrototypeOf([].values())) as object;
  drop(iterator, "drop", "every", "filter", "find", "flatMap", "forEach", "map", "reduce", "some");
  drop(iterator, "take", "toArray");
  drop(globalThis, "CloseWatcher", "cookieStore", "Iterator", "navigation", "scheduler");
};
