/** The page a program is in, for one that has none: it is in front, or not, and has a network. */
import { Effect } from "effect";

const NAMES = ["document", "addEventListener", "removeEventListener"] as const;

/** What the browser says to the page, and not to its document. */
const OF_THE_WINDOW = new Set(["online", "offline", "pagehide", "pageshow"]);

/** Puts a page around what is built after it, until the scope closes. */
export const install = Effect.acquireRelease(
  Effect.sync(() => {
    const before = NAMES.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
    const window = new EventTarget();
    const document = new EventTarget();
    const page = {
      state: "visible" as "visible" | "hidden",
      dispatch: (event: string) =>
        (OF_THE_WINDOW.has(event) ? window : document).dispatchEvent(new Event(event)),
    };
    Object.defineProperty(document, "visibilityState", { get: () => page.state });
    const values = {
      document,
      addEventListener: window.addEventListener.bind(window),
      removeEventListener: window.removeEventListener.bind(window),
    };
    for (const name of NAMES) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        writable: true,
        value: values[name],
      });
    }
    return { before, page };
  }),
  ({ before }) =>
    Effect.sync(() => {
      for (const [index, name] of NAMES.entries()) {
        const old = before[index];
        if (old === undefined) Reflect.deleteProperty(globalThis, name);
        else Object.defineProperty(globalThis, name, old);
      }
    }),
).pipe(Effect.map(({ page }) => page));

/** A page that may have no Web Locks: one that comes over plain http. */
export const unlocked = Effect.acquireRelease(
  Effect.sync(() => {
    const before = Object.getOwnPropertyDescriptor(globalThis, "navigator")!;
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
    return before;
  }),
  (before) => Effect.sync(() => Object.defineProperty(globalThis, "navigator", before)),
);

/** The `localStorage` of a page, as a browser gives it: it refuses what there is no room for. */
export const storage = Effect.acquireRelease(
  Effect.sync(() => {
    const items = new Map<string, string>();
    const lengthOf = (all: ReadonlyMap<string, string>) => [...all].flat().join("").length;
    const page = {
      items,
      /** How many characters it takes. A browser gives a site about five million. */
      room: Number.POSITIVE_INFINITY,
      /** Has another script of the site take all that is left. */
      fill: () => void (page.room = lengthOf(items)),
    };
    const localStorage = {
      get length() {
        return items.size;
      },
      key: (index: number) => [...items.keys()][index] ?? null,
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, text: string) => {
        if (lengthOf(new Map(items).set(key, text)) > page.room) {
          throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        }
        items.set(key, text);
      },
      removeItem: (key: string) => void items.delete(key),
      clear: () => items.clear(),
    };
    Object.assign(globalThis, { window: { localStorage } });
    return page;
  }),
  () => Effect.sync(() => void Reflect.deleteProperty(globalThis, "window")),
);
