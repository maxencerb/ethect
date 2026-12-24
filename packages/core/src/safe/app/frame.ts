/**
 * The page around this one, when this one is in a frame.
 *
 * ```text
 * no `window`, or `window.parent` is it   no page around
 * location.ancestorOrigins[0]             its origin, in the browsers that say it: Chrome, Safari,
 *                                         and Firefox from 148 on. One that does not let the page
 *                                         read it says nothing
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

/** What the browser says of the page around, when it says something and the page may read it. */
const named = ({ location }: Window): string | undefined => {
  try {
    const said = location?.ancestorOrigins?.[0];
    // `"null"` is what a browser says of an origin it hides
    return said === "null" ? undefined : said;
  } catch {
    return undefined;
  }
};

/** The page around this one, or `undefined` when the page is not in a frame. */
export const around = (): Frame | undefined => {
  if (typeof window === "undefined") return undefined;
  const page = window;
  const { parent } = page;
  if (!parent || parent === page) return undefined;
  return {
    parent: named(page),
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
