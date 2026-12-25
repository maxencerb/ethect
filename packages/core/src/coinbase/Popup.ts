/**
 * How a page opens the window of a wallet and talks to it: `window.open`, and
 * `postMessage` both ways. A test gives another one.
 */
import { Context, Data, Effect, Layer, type Scope } from "effect";

/** The browser did not let the page open a window. A click lets it, unless `clicked` is `true`. */
export class Refused extends Data.TaggedError("PopupRefused")<{
  /** `CoinbaseWallet.blocked` gives it to the page, for the person to read. */
  readonly message: string;
  /** It was asked for in a click, so that another click changes nothing. */
  readonly clicked?: boolean;
}> {}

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
    ) => Effect.Effect<Page, Refused, Scope.Scope>;
  }
>()("@ethect/core/coinbase/Popup") {}

/** Why nothing opened, and what the person can do. A frame decides what the page in it may open. */
const refusal = (page: Window, clicked: boolean): Refused => {
  if (!clicked) return new Refused({ message: "The browser blocked the popup of the wallet" });
  const outside = page.parent === page ? "" : ", or open this page outside of the frame it is in";
  return new Refused({
    clicked,
    message: `The browser blocks the popup of the wallet, even in a click: allow popups for this page${outside}`,
  });
};

const WIDTH = 420;
const HEIGHT = 700;

/** `window.open`, 420 by 700, in the middle of the page. */
export const browser: Layer.Layer<Popup> = Layer.sync(Popup)(() => ({
  available: typeof window !== "undefined",
  open: (url, receive) =>
    Effect.gen(function* () {
      const page = globalThis.window as Window | undefined;
      if (page === undefined) {
        return yield* new Refused({ message: "There is no browser here to open a popup" });
      }
      const popup = yield* Effect.acquireRelease(
        Effect.suspend(() => {
          const left = (page.innerWidth - WIDTH) / 2 + page.screenX;
          const top = (page.innerHeight - HEIGHT) / 2 + page.screenY;
          // read first: a window that opens uses the click up
          const clicked = page.navigator?.userActivation?.isActive === true;
          const opened = page.open(
            url,
            // a name of its own: under a known one, the browser gives back an old window
            `wallet_${crypto.randomUUID()}`,
            `width=${WIDTH}, height=${HEIGHT}, left=${left}, top=${top}`,
          );
          // `null` from a browser. An extension that blocks popups gives what it likes
          return opened ? Effect.succeed(opened) : Effect.fail(refusal(page, clicked));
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
