/**
 * The wallets of a browser: those that announce themselves (EIP-6963), or
 * `window.ethereum` when none does.
 *
 * ```text
 * no `window`                               an empty list, for good
 * listens to "eip6963:announceProvider" on window, then dispatches "eip6963:requestProvider"
 * an announcement { info, provider }        a wallet { id: info.rdns, name, icon, provider,
 *                                           kind: "extension" }. The same provider again may have
 *                                           another name. Another one with that id is left out: the
 *                                           first to have an id keeps it
 * after one turn of the event loop          `window.ethereum`, when no wallet announced itself:
 *                                           a wallet { id: "injected", name: "Browser wallet",
 *                                           kind: "extension" }.
 *                                           At once when it is the host of the page, and with the
 *                                           name of its app when that is known
 * a wallet announces itself later           "injected" is gone
 * the scope closes                          the listener is removed
 * ```
 *
 * `window.ethereum` is most often a wallet that announced itself too, and under another object
 * (Rabby, Rainbow, Ambire): beside its name, it would be the same wallet twice.
 *
 * A wallet has `host: true`, and no `kind`, when the page is open in the browser of its app:
 *
 * ```text
 * `isCoinbaseBrowser` on its provider,      Coinbase Wallet
 *   or CoinbaseWalletRN/ in the user agent
 * `window.ReactNativeWebView`               the web view of an app, where no extension exists:
 *                                           MetaMask, Rainbow, Rabby, Ledger Wallet. It says no name
 * `isTrust` on its provider, on a phone     Trust Wallet
 * ```
 */
import { Effect, Layer, Option, Predicate, Schema, Stream, SubscriptionRef } from "effect";
import { inApp } from "../internal/coinbaseApp.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";
import { INJECTED, type Wallet, Wallets } from "./service.ts";
import { of } from "./sources.ts";

const ANNOUNCE = "eip6963:announceProvider";
const REQUEST = "eip6963:requestProvider";

const has = (value: object, flag: string) => Reflect.get(value, flag) === true;

/** The app around the page. Many say no name. */
interface Host {
  readonly name?: string;
}

/**
 * The app this wallet is of, when the page is open in its browser. An extension on a phone is no
 * host: one taken for a host would prompt as the page loads, one that is missed costs a click.
 */
const hostOf = (page: Window, provider: Eip1193.Provider): Host | undefined =>
  Option.getOrUndefined(
    // A getter of the page or of the wallet may throw: that wallet says nothing of itself.
    Option.liftThrowable(() => {
      if (inApp(page, provider)) return { name: "Coinbase Wallet" };
      if ("ReactNativeWebView" in page) return {};
      const agent = page.navigator?.userAgent ?? "";
      const onPhone = /Android|iPhone|iPad|iPod/.test(agent);
      return has(provider, "isTrust") && onPhone ? { name: "Trust Wallet" } : undefined;
    })(),
  );

/** A wallet, and the object it gave: another object under the same id is another wallet. */
interface Found {
  readonly wallet: Wallet;
  readonly provider: Eip1193.Provider;
}

const found = (
  page: Window,
  provider: Eip1193.Provider,
  info: { readonly id: string; readonly name?: string; readonly icon?: unknown },
): Found => {
  const host = hostOf(page, provider);
  return {
    provider,
    wallet: {
      id: info.id,
      name: info.name ?? host?.name ?? "Browser wallet",
      ...(Predicate.isString(info.icon) ? { icon: info.icon } : {}),
      provider: Effect.succeed(provider),
      ...(host === undefined ? { kind: "extension" as const } : { host: true }),
    },
  };
};

const isProvider = (value: unknown): value is Eip1193.Provider =>
  Predicate.hasProperty(value, "request") && Predicate.isFunction(value.request);

// Anything on the page can dispatch the event: what is not an announcement is left out. It is read
// once: its parts may be getters, which give something else the next time.
const announcement = Schema.decodeUnknownOption(
  Schema.Struct({
    info: Schema.Struct({
      rdns: Schema.String,
      name: Schema.String,
      icon: Schema.optional(Schema.Unknown),
    }),
    provider: Schema.declare(isProvider),
  }),
);

/** As long as the name of a site may be, which an id is, written backwards. A cookie keeps it. */
const LONGEST_ID = 253;

/** A page puts the name in a sentence. It is as long at most as that of a WalletConnect peer. */
const LONGEST_NAME = 200;

/** A name, cut between two characters: one of them may be two of a string. */
const cut = (name: string): string =>
  Array.from(name.slice(0, 2 * LONGEST_NAME))
    .slice(0, LONGEST_NAME)
    .join("");

/** What a wallet announced about itself. */
const announced = (page: Window, event: Event): Found | undefined => {
  const detail = Option.getOrUndefined(announcement((event as CustomEvent<unknown>).detail));
  return detail && detail.info.rdns.length <= LONGEST_ID
    ? found(page, detail.provider, {
        id: detail.info.rdns,
        name: cut(detail.info.name),
        icon: detail.info.icon,
      })
    : undefined;
};

/** Whether a provider says something else of itself than it did. */
const isNews = (known: Found, wallet: Found) =>
  known.provider === wallet.provider &&
  (known.wallet.name !== wallet.wallet.name || known.wallet.icon !== wallet.wallet.icon);

type List = ReadonlyArray<Found>;

/** A wallet announced itself: it stays where it was, or takes the last place. */
const add =
  (wallet: Found) =>
  (list: List): List => {
    const known = list.find((other) => other.wallet.id === wallet.wallet.id);
    if (known !== undefined) {
      return isNews(known, wallet) ? list.map((it) => (it === known ? wallet : it)) : list;
    }
    // `window.ethereum` stood for a wallet without a name: now there is one with a name.
    return [...list.filter((other) => other.wallet.id !== INJECTED), wallet];
  };

/** `window.ethereum`, unless a wallet announced itself. */
const inject =
  (injected: Found) =>
  (list: List): List =>
    list.length > 0 ? list : [injected];

const wallets = (list: List) => list.map((known) => known.wallet);

const listening = (page: Window): Layer.Layer<Wallets> =>
  Layer.effect(Wallets)(
    Effect.gen(function* () {
      const known = yield* SubscriptionRef.make<List>([]);
      // Nobody is told of a change that leaves the list as it was.
      const change = (to: (list: List) => List) =>
        SubscriptionRef.updateSome(known, (list) => {
          const next = to(list);
          return next === list ? Option.none() : Option.some(next);
        });
      // The page and its wallets are someone else's code: what they throw is no wallet.
      const reading = <A>(read: () => A, then: (value: A) => Effect.Effect<unknown>) =>
        Effect.ignore(Effect.flatMap(Effect.try(read), then));

      // Called by the page, outside of any fiber: the list has changed when it returns.
      const onAnnounce = (event: Event) =>
        void Effect.runFork(
          reading(
            () => announced(page, event),
            (wallet) => (wallet === undefined ? Effect.void : change(add(wallet))),
          ),
        );
      yield* Effect.acquireRelease(
        Effect.ignore(Effect.try(() => page.addEventListener(ANNOUNCE, onAnnounce))),
        () => Effect.ignore(Effect.try(() => page.removeEventListener(ANNOUNCE, onAnnounce))),
      );
      // The wallets that are there answer before this returns.
      yield* Effect.ignore(Effect.try(() => page.dispatchEvent(new Event(REQUEST))));
      const injected = (which: (wallet: Wallet) => boolean) =>
        reading(
          () => {
            const { ethereum } = page as { readonly ethereum?: unknown };
            return isProvider(ethereum) ? found(page, ethereum, { id: INJECTED }) : undefined;
          },
          (known) =>
            known !== undefined && which(known.wallet) ? change(inject(known)) : Effect.void,
        );
      // The host is in the list from the start: an app that opens looks for it there.
      yield* injected((wallet) => wallet.host === true);
      // One turn later, so that a wallet that announces itself in this one is never shown twice.
      yield* Effect.yieldNow.pipe(
        Effect.andThen(injected(() => true)),
        Effect.forkScoped({ startImmediately: true }),
      );

      return {
        get: Effect.map(SubscriptionRef.get(known), wallets),
        changes: Stream.map(SubscriptionRef.changes(known), wallets),
      };
    }),
  );

/** Injected wallets: EIP-6963 announcements, or `window.ethereum` when there is none. */
export const browser: Layer.Layer<Wallets> = Layer.unwrap(
  Effect.sync(() => (typeof window === "undefined" ? of([]) : listening(window))),
);
