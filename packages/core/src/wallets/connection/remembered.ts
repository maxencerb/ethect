/**
 * The connection that the next visit finds again. Three things of this folder, and nothing else:
 *
 * ```text
 * fromCookie(document.cookie)                   the `initial` of `layer`
 * each of `changes`                             document.cookie = toCookie(state)
 * reconnect                                     once, when the layer is built
 * ```
 *
 * It has no state of its own. A page that is rendered on a server, or that keeps the connection in
 * another store, writes these three itself.
 */
import { type Duration, Effect, Layer, Option, Stream } from "effect";
import type { Wallets } from "../service.ts";
import { fromCookie, toCookie } from "./cookie.ts";
import { layer } from "./layer.ts";
import { Connection } from "./service.ts";

/**
 * `Connection.layer` for a page that only the browser renders: it starts from the connection its
 * cookie holds, keeps the cookie in step with the wallet, and runs `Connection.reconnect` once.
 * Where there is no `document`, it is `Connection.layer()`.
 *
 * These are `fromCookie`, `toCookie` and `reconnect`. A page rendered on a server, or another
 * store, takes the three in its place.
 */
export const remembered = (
  options: {
    /** How long `reconnect` waits for a wallet to show up, then for its answer. Default 2 seconds. */
    readonly reconnectTimeout?: Duration.Input;
    /** The name of the cookie. Default `"connection"`. */
    readonly name?: string;
    /** How long the browser keeps it. Default a year. */
    readonly maxAge?: Duration.Input;
    /** Default `"/"`: every page of the site reads it. */
    readonly path?: string;
    /** Left out by default: the cookie is for the host that set it, and not its subdomains. */
    readonly domain?: string;
    /** Only sent over HTTPS. Default `false`, and always `true` with `sameSite: "none"`. */
    readonly secure?: boolean;
    /** Default `"lax"`. */
    readonly sameSite?: "strict" | "lax" | "none";
  } = {},
): Layer.Layer<Connection, never, Wallets> =>
  Layer.suspend(() => {
    if (typeof document === "undefined") return layer(options);
    const page = document;
    // In a sandboxed frame a page has no cookies, and both of these throw.
    const read = Option.liftThrowable(() => page.cookie);
    const write = Option.liftThrowable((cookie: string) => {
      page.cookie = cookie;
    });
    const kept = Connection.use(({ changes, reconnect }) =>
      Effect.andThen(
        Effect.forkScoped(
          Stream.runForEach(changes, (state) => Effect.sync(() => write(toCookie(state, options)))),
        ),
        Effect.forkScoped(reconnect),
      ),
    );
    const initial = fromCookie(Option.getOrUndefined(read()), options);
    return Layer.provideMerge(Layer.effectDiscard(kept), layer({ ...options, initial }));
  });
