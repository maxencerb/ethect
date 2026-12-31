/**
 * The connection that the next visit finds again. Three things of this folder:
 *
 * ```text
 * fromCookie(document.cookie)                   the `initial` of `layer`
 * each of `changes`                             document.cookie = toCookie(state)
 * reconnect                                     once, when the layer is built
 * ```
 *
 * A wallet that does not answer at a visit is not forgotten: it was late, or locked, or this
 * browser has it no more. Neither is one that is locked while the page is open. What the cookie has:
 *
 * ```text
 * connected                                  that wallet
 * connecting to B                            B as `asked`, beside the wallet that was connected, if one was
 * connecting, given up or refused            the wallet that was connected, if one was
 * disconnected by the user                   nothing, and the wallet the user `left`, one that did not
 *                                            answer at this visit included
 * disconnected since the wallet did not
 * answer, or has no account any more         what it had before: it is asked again at the next one
 * disconnected since the page opened, with
 * no cookie or one that does not read        the same: another release of the page may read it
 * ```
 *
 * Several tabs have one cookie. A tab writes what its user does, and what its wallet says while the
 * cookie still names the wallets this tab left there. Otherwise another tab changed it since, and
 * it stays. The cookie is read again before a wallet that answers late is connected, and when a
 * browser brings back a page that it kept aside (`pageshow`, `persisted`): changed since, the page
 * starts again from it.
 *
 * In a frame, a cookie that is not there once it was written is written again with `partitioned`,
 * and so is each one after it. The site around is another one: Safe{Wallet}, for an app it opens.
 */
import { type Duration, Effect, Layer, Option, Stream } from "effect";
import type { CookieOptions, State } from "../Connection.ts";
import type { Wallets } from "../service.ts";
import { fromCookie, toCookie, valueOf } from "./cookie.ts";
import { toJson } from "./json.ts";
import { layer, sharing } from "./layer.ts";
import { Connection } from "./service.ts";
import { type Disconnected, disconnected, type Reconnecting } from "./state.ts";

/** What a page has with no cookie, or with one that does not read, until its user does something. */
const NOTHING = toJson(disconnected);

type Settled = Exclude<State, { readonly _tag: "Connecting" }>;

/** The wallets a cookie names. The accounts and the chain change with no wallet picked. */
const walletsOf = (held: Disconnected | Reconnecting): string =>
  held._tag === "Disconnected"
    ? JSON.stringify({ left: held.left, asked: held.asked })
    : JSON.stringify({ wallet: held.wallet, asked: held.asked });

/** `next`, unless it only says that the wallet known before has no account to give now. */
const following = (known: Settled, next: Settled): Settled =>
  known._tag !== "Disconnected" && next._tag === "Disconnected" && next.left === undefined
    ? known
    : next;

/**
 * What is written of each state, or nothing. `held` is what the cookie has by then, and `changed`
 * whether another tab wrote it.
 */
const writing = (initial: Settled) => {
  /** The connection to write, beside a wallet that is asked. */
  let known = initial;
  /**
   * It is the one of another tab: the user picked a wallet here since, and has not connected it.
   */
  let borrowed = false;
  let asked: string | undefined;
  let left = initial._tag === "Disconnected" ? initial.left : undefined;

  return (state: State, held: Settled, changed: boolean): State | undefined => {
    if (state._tag === "Connecting") {
      asked = state.wallet;
      if (changed) {
        known = held;
        borrowed = true;
      } else if (!borrowed) {
        known = following(known, state.replaces ?? { ...disconnected, ...leaving(state.left) });
      }
      const connecting = { _tag: state._tag, wallet: state.wallet };
      return known._tag === "Disconnected"
        ? { ...connecting, ...leaving(known.left) }
        : { ...connecting, replaces: known };
    }
    const gone = state._tag === "Disconnected" ? state.left : undefined;
    // The user connected a wallet in this tab, or left one.
    const acted = state._tag === "Connected" ? state.wallet === asked : (gone ?? left) !== left;
    asked = undefined;
    left = gone;
    if (acted) {
      known = state;
      borrowed = false;
    } else if (changed) {
      return undefined;
    } else if (!borrowed) {
      known = following(known, state);
    }
    return known;
  };
};

const leaving = (left: string | undefined) => (left === undefined ? {} : { left });

/**
 * Layer: the connection of a page, which finds its wallet again at the next visit. A cookie
 * remembers the wallet for a year. It is asked again when the page opens, without a prompt. A wallet
 * the page runs inside may prompt then.
 *
 * It is `Connection.layer`, started from the connection the cookie holds, with one
 * `Connection.reconnect`. Where there is no `document`, on a server, it is `Connection.layer()`.
 *
 * These are `fromCookie`, `toCookie` and `reconnect`. Another store takes the three in its place.
 */
export const remembered = (
  options: CookieOptions & {
    /**
     * How long `reconnect` waits for a wallet to show up, then for its answer. Default 2 seconds.
     */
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
    /** The value of the first cookie of that name: it is the one that is read. */
    const value = () => Option.flatMap(read(), (cookies) => valueOf(cookies, options.name));
    const held = () => fromCookie(Option.getOrUndefined(read()), options);

    let initial = held();
    if (options.partitioned === true && Option.isSome(value())) {
      // The usual cookie, of before the app asked for this one, would be read in its place.
      write(
        toCookie(disconnected, { ...options, partitioned: false, sameSite: "none", maxAge: 0 }),
      );
      if (Option.isSome(value())) initial = held();
    }
    /** The wallets in the cookie, once this tab has written it. */
    let mine = walletsOf(held());
    let toWrite = writing(initial);

    const has = (cookie: string) => Option.exists(value(), (text) => cookie.includes(`=${text};`));
    const framed = typeof window !== "undefined" && window.parent !== window;
    // An app that said which cookie it wants gets that one.
    let mayChange =
      framed && options.partitioned === undefined && (options.sameSite ?? "none") === "none";
    let attributes: CookieOptions = options;
    const put = (state: State) => {
      const cookie = toCookie(state, attributes);
      write(cookie);
      if (!mayChange || has(cookie)) return;
      mayChange = false;
      attributes = { ...options, partitioned: true };
      write(toCookie(state, attributes));
    };
    let last: string | undefined;
    const keep = (state: State) => {
      const now = held();
      const next = toWrite(state, now, walletsOf(now) !== mine);
      if (next === undefined || toJson(next) === last) return;
      if (last === undefined && toJson(next) === NOTHING && toJson(now) === NOTHING) return;
      last = toJson(next);
      put(next);
      mine = walletsOf(held());
    };

    const kept = Connection.use(({ changes, reconnect }) =>
      Effect.andThen(
        Effect.forkScoped(
          Stream.runForEach(changes, (state) => Effect.sync(() => keep(state))),
          { startImmediately: true },
        ),
        // Whoever signs as the page opens waits for the reconnection: it has to run by then.
        Effect.forkScoped(reconnect, { startImmediately: true }),
      ),
    );
    const back =
      typeof window === "undefined"
        ? Stream.empty
        : Stream.fromEventListener<PageTransitionEvent>(window, "pageshow").pipe(
            Stream.filter(({ persisted }) => persisted && walletsOf(held()) !== mine),
            Stream.map(() => {
              const now = held();
              mine = walletsOf(now);
              toWrite = writing(now);
              return now;
            }),
          );
    const names = (wallet: string) => {
      const now = held();
      return now._tag === "Reconnecting" && now.wallet === wallet;
    };
    const connection = sharing({ ...options, initial }, { names, changed: back });
    return Layer.provideMerge(Layer.effectDiscard(kept), connection);
  });
