/** Where the package draws a button by itself: in `<ethect-wallet>`, and at the end of a page with none. */
import { Effect, Layer } from "effect";
import { Component, Query } from "effect/ui";
import { BrowserHost } from "effect/ui/html";
import { WalletButton } from "../WalletButton.ts";
import type { ElementOptions } from "../WalletUi.ts";
import { read } from "./attributes.ts";
import type { Look } from "./props.ts";
import { endOf } from "./reach.ts";
import { sheet } from "./sheet.ts";
import { NAME } from "./tag.ts";

/**
 * Draws the button of an element in its shadow root until the scope closes, as its attributes and the
 * page say. Gives what reads them again. The elements of one layer have one cache: what several of them
 * show is read once.
 */
export const inShadow = (options: ElementOptions<any>, cache: Query.Cache["Service"]) => {
  const Button = WalletButton.pipe(Component.provide(Layer.succeed(Query.Cache)(cache)));
  /** The attributes that did not read: each is told once, whichever tags have it. */
  const told = new Set<string>();
  return Effect.fnUntraced(function* (element: Element, root: ShadowRoot) {
    // One for each element: a page of Safari 17.0 crashes when two of them share one that has `:has()`.
    const styles = new CSSStyleSheet();
    styles.replaceSync(sheet);
    root.adoptedStyleSheets = [styles];
    const log = Effect.runForkWith(yield* Effect.context());
    const props = () =>
      read(options, element, (attribute, why) => {
        const text = `${attribute}="${element.getAttribute(attribute)}"`;
        if (told.has(text)) return;
        told.add(text);
        log(
          Effect.logWarning(`<${NAME} ${text}> does not read, and is as with no ${attribute}`, why),
        );
      });
    const button = yield* BrowserHost.mountEffect(Button, props(), root as Node as Element, {
      head: false,
      onEmit: (event) => {
        const name = event._tag.toLowerCase();
        const init = { detail: event, bubbles: true, composed: true };
        // a panel that this closes holds the page, and its focus, until it is drawn again
        queueMicrotask(() => element.dispatchEvent(new CustomEvent(name, init)));
      },
    });
    const again = () => button.setProps(props());
    const languages = new MutationObserver(again);
    languages.observe(document, { attributeFilter: ["lang"], subtree: true });
    yield* Effect.addFinalizer(() => Effect.sync(() => languages.disconnect()));
    return again;
  });
};

/**
 * An empty element at the end of the page, or of the modal dialog that is over it, until the scope
 * closes. The dialog may go, as one does that a press closes: it moves then, with what it shows.
 */
const atEnd = Effect.acquireRelease(
  Effect.sync(() => {
    const element = document.createElement("div");
    // the page may lay out its children with a space between
    element.style.position = "fixed";
    const put = () => {
      if (element.isConnected) return;
      endOf(document).append(element);
      going.disconnect();
      for (let at = element.parentNode; at !== null; at = at.parentNode) {
        going.observe(at, { childList: true });
      }
    };
    const going = new MutationObserver(put);
    put();
    return { element, going };
  }),
  ({ element, going }) =>
    Effect.sync(() => {
      going.disconnect();
      element.remove();
    }),
).pipe(Effect.map(({ element }) => element));

/** Adds a button to a page that has the style sheet. It draws nothing but its panels. */
export const addInPage = Effect.fnUntraced(function* (look: Look) {
  const element = yield* atEnd;
  yield* BrowserHost.mountEffect(WalletButton, { ...look, show: [] }, element, {
    head: false,
    // a button of the app may be a root too, and would have the same ids
    key: "added",
  });
  return element;
});

/** The same for a page that has no style sheet of ours. */
export const addInShadow = Effect.fnUntraced(function* (draw: ReturnType<typeof inShadow>) {
  const element = yield* atEnd;
  element.setAttribute("show", "");
  yield* draw(element, element.attachShadow({ mode: "open" }));
  return element;
});
