/**
 * The page around this one, when this one is in a frame.
 *
 * ```text
 * no `window`, or `window.parent` is it   no page around
 * location.ancestorOrigins[0]             its origin, in the browsers that say it: Chrome, Safari,
 *                                         and Firefox from 148 on
 * window.parent.postMessage(m, origin)    given to that page only when its origin is this one
 * "message" on window                     kept when its source is `window.parent`
 * ```
 */

/** What the page around sent, with the origin it sent it from. */
export interface Received {
  readonly origin: string;
  readonly data: unknown;
}

/** The page around, as this one sees it. */
export interface Frame {
  /** Its origin, when the browser says it. */
  readonly parent: string | undefined;
  /** Sends it a message, which it receives when its origin is `origin`. */
  readonly post: (message: unknown, origin: string) => void;
  /** Listens to what it sends. Gives what stops it. */
  readonly listen: (listener: (message: Received) => void) => () => void;
}

/** The page around this one, or `undefined` when the page is not in a frame. */
export const around = (): Frame | undefined => {
  if (typeof window === "undefined") return undefined;
  const page = window;
  const { parent } = page;
  if (!parent || parent === page) return undefined;
  // `"null"` is what a browser says of an origin it hides
  const said = page.location?.ancestorOrigins?.[0];
  return {
    parent: said === "null" ? undefined : said,
    post: (message, origin) => parent.postMessage(message, origin),
    listen: (listener) => {
      const heard = (event: MessageEvent<unknown>) => {
        if (event.source === parent) listener(event);
      };
      page.addEventListener("message", heard);
      return () => page.removeEventListener("message", heard);
    },
  };
};
