/*
 * A browser of 2023: Safari 16.6, Chrome 113 or Firefox 121. The phone of somebody that gets no new version
 * stays there.
 */

/** A file as such a browser reads it: it passes over the styles that it does not know. */
export const asRead = (file: string): string =>
  file
    .replaceAll(/@supports \(color: ?light-dark\(/g, "@supports (color:of-2024(")
    .replaceAll(":popover-open", ":of-2023");

/** What the browsers of 2023 do not have, and what one of them alone has not. */
export type Old = "Chrome" | "Safari";

/** Runs in a page before its scripts, and takes what came later. */
export const older = (browser: Old): void => {
  const drop = (from: object | undefined, ...names: ReadonlyArray<string>) => {
    for (const name of names) if (from !== undefined) Reflect.deleteProperty(from, name);
  };
  if (browser === "Safari") {
    drop(Element.prototype, "checkVisibility");
    // it has `scrollbar-gutter` since 18.2: a style that is not known is not there, not even empty
    CSS.supports = new Proxy(CSS.supports, {
      apply: (supports, css, asked: [string, string?]) =>
        asked[0] !== "scrollbar-gutter" && Reflect.apply(supports, css, asked),
    });
    const styleOf = window.getComputedStyle.bind(window);
    window.getComputedStyle = (...of) =>
      new Proxy(styleOf(...of), {
        get: (style, name) => {
          const value: unknown = name === "scrollbarGutter" ? undefined : Reflect.get(style, name);
          return typeof value === "function" ? value.bind(style) : value;
        },
      });
  } else {
    // two of the names it is asked with came in Chrome 121, and one that is not known is passed over
    const isVisible = Reflect.get(Element.prototype, "checkVisibility");
    Element.prototype.checkVisibility = function (asked = {}) {
      const { opacityProperty: _opacity, visibilityProperty: _visibility, ...known } = asked;
      return Reflect.apply(isVisible, this, [known]);
    };
  }
  drop(Element.prototype, "getHTML", "moveBefore", "setHTMLUnsafe");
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
