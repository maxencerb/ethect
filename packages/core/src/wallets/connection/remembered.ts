/**
 * The connection that the next visit finds again. Three things of this folder:
 *
 * ```text
 * fromCookie(document.cookie)                   the `initial` of `layer`
 * each of `changes`                             document.cookie = toCookie(state)
 * reconnect                                     once, when the layer is built
 * ```
 *
 * A wallet that does not answer at a visit is not forgotten: it was late, or locked, or this browser
 * has it no more. What the cookie has:
 *
 * ```text
 * connected                                  that wallet
 * connecting to B                            B as `asked`, beside the wallet that was connected, if one was
 * connecting, given up or refused            the wallet that was connected, if one was
 * disconnected by the user or by the wallet  nothing, and the wallet the user `left`, one that did not
 *                                            answer at this visit included
 * disconnected since the wallet did not
 * answer at this visit                       what it had before: it is asked again at the next one
 * ```
 *
 * In a frame, a cookie that is not there once it was written is written again with `partitioned`,
 * and so is each one after it. The site around is another one: Safe{Wallet}, for an app it opens.
 */
import { type Duration, Effect, Layer, Option, Stream } from "effect";
import type { CookieOptions, State } from "../Connection.ts";
import type { Wallets } from "../service.ts";
import { fromCookie, toCookie } from "./cookie.ts";
import { layer } from "./layer.ts";
import { Connection } from "./service.ts";
import { disconnected } from "./state.ts";

type Settled = Exclude<State, { readonly status: "connecting" }>;

/** What is written of each state, from what the page started with. */
const writing = (initial: Settled) => {
  let known = initial;
  return (state: State): State => {
    const settled = state.status === "connecting" ? (state.replaces ?? disconnected) : state;
    const unanswered =
      known.status === "reconnecting" &&
      settled.status === "disconnected" &&
      settled.left === undefined;
    if (!unanswered) known = settled;
    if (state.status !== "connecting") return known;
    return known.status === "disconnected" ? state : { ...state, replaces: known };
  };
};

/**
 * `Connection.layer` for a page, whether a server renders it or not: it starts from the connection
 * its cookie holds, keeps the cookie in step with the wallet, and runs `Connection.reconnect` once.
 * Where there is no `document`, on a server, it is `Connection.layer()`.
 *
 * These are `fromCookie`, `toCookie` and `reconnect`. Another store takes the three in its place.
 */
export const remembered = (
  options: CookieOptions & {
    /** How long `reconnect` waits for a wallet to show up, then for its answer. Default 2 seconds. */
    readonly reconnectTimeout?: Duration.Input;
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
    const initial = fromCookie(Option.getOrUndefined(read()), options);
    const written = writing(initial);

    const has = (cookie: string) =>
      Option.exists(read(), (held) => held.split("; ").includes(cookie.split(";")[0]!));
    const framed = typeof window !== "undefined" && window.parent !== window;
    // An app that said which cookie it wants gets that one.
    let mayChange =
      framed && options.partitioned === undefined && (options.sameSite ?? "none") === "none";
    let attributes: CookieOptions = options;
    const keep = (state: State) => {
      const cookie = toCookie(state, attributes);
      write(cookie);
      if (!mayChange || has(cookie)) return;
      mayChange = false;
      attributes = { ...options, partitioned: true };
      write(toCookie(state, attributes));
    };

    const kept = Connection.use(({ changes, reconnect }) =>
      Effect.andThen(
        Effect.forkScoped(
          changes.pipe(
            Stream.map(written),
            // The same again is not written: another tab may have changed the cookie since.
            Stream.changes,
            Stream.runForEach((state) => Effect.sync(() => keep(state))),
          ),
          { startImmediately: true },
        ),
        // Whoever signs as the page opens waits for the reconnection: it has to run by then.
        Effect.forkScoped(reconnect, { startImmediately: true }),
      ),
    );
    return Layer.provideMerge(Layer.effectDiscard(kept), layer({ ...options, initial }));
  });
