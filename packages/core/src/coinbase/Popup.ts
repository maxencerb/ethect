/**
 * How a page opens the window of a wallet and talks to it: `window.open`, and
 * `postMessage` both ways. A test gives another one.
 */
import { Context, Data, Effect, Layer, type Scope } from "effect";

/** The browser did not let the page open a window. A click lets it. */
export class PopupRefused extends Data.TaggedError("PopupRefused")<{
  readonly message: string;
}> {}

export { PopupRefused as Refused };

/** A window that was opened. The scope it was opened in closes it. */
export interface Page {
  /** To the origin that was opened, and to no other. */
  readonly post: (message: unknown) => Effect.Effect<void>;
  readonly focus: Effect.Effect<void>;
  /** Whether the window is gone, or was cut off from the page that opened it. */
  readonly closed: Effect.Effect<boolean>;
}

/** How a page opens the window of a wallet and talks to it. */
export class Popup extends Context.Service<
  Popup,
  {
    /** Whether windows open here. Where they do not, on a server, the wallet is not listed. */
    readonly available: boolean;
    /**
     * Opens `url` before it does anything else, so that it is still in the click. `receive` is
     * given each message that comes from the window it opened, at the origin of `url`, and none
     * from elsewhere: another window of the same wallet would end this one.
     */
    readonly open: (
      url: URL,
      receive: (message: unknown) => void,
    ) => Effect.Effect<Page, PopupRefused, Scope.Scope>;
  }
>()("@ethect/core/coinbase/Popup") {}

const WIDTH = 420;
const HEIGHT = 700;

/** `window.open`, 420 by 700, in the middle of the page. */
export const browser: Layer.Layer<Popup> = Layer.sync(Popup)(() => ({
  available: typeof window !== "undefined",
  open: (url, receive) =>
    Effect.gen(function* () {
      const page = globalThis.window as Window | undefined;
      if (page === undefined) {
        return yield* new PopupRefused({ message: "There is no browser here to open a popup" });
      }
      const popup = yield* Effect.acquireRelease(
        Effect.suspend(() => {
          const left = (page.innerWidth - WIDTH) / 2 + page.screenX;
          const top = (page.innerHeight - HEIGHT) / 2 + page.screenY;
          const opened = page.open(
            url,
            // a name of its own: under a known one, the browser gives back an old window
            `wallet_${crypto.randomUUID()}`,
            `width=${WIDTH}, height=${HEIGHT}, left=${left}, top=${top}`,
          );
          return opened === null
            ? Effect.fail(
                new PopupRefused({ message: "The browser blocked the popup of the wallet" }),
              )
            : Effect.succeed(opened);
        }),
        (opened) => Effect.sync(() => opened.close()),
      );
      // Another window of the wallet, an old one or one in a frame, says nothing about this one.
      const listener = (event: MessageEvent<unknown>) => {
        if (event.source === popup && event.origin === url.origin) receive(event.data);
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => page.addEventListener("message", listener)),
        () => Effect.sync(() => page.removeEventListener("message", listener)),
      );
      popup.focus();
      return {
        post: (message) => Effect.sync(() => popup.postMessage(message, url.origin)),
        focus: Effect.sync(() => popup.focus()),
        closed: Effect.sync(() => popup.closed),
      };
    }),
}));
