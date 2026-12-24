/**
 * The wallets of a browser: those that announce themselves (EIP-6963), or
 * `window.ethereum` when none does.
 *
 * ```text
 * no `window`                               an empty list, for good
 * listens to "eip6963:announceProvider" on window, then dispatches "eip6963:requestProvider"
 * an announcement { info, provider }        a wallet { id: info.rdns, name, icon, provider }
 *                                           the same id again replaces it
 * after one turn of the event loop          `window.ethereum`, when no wallet announced itself:
 *                                           a wallet { id: "injected", name: "Browser wallet" }
 * a wallet announces itself later           "injected" is gone
 * the scope closes                          the listener is removed
 * ```
 *
 * `window.ethereum` is most often a wallet that announced itself too, and under another object
 * (Rabby, Rainbow, Ambire): beside its name, it would be the same wallet twice.
 */
import { Effect, Layer, Option, Predicate, Schema, Stream, SubscriptionRef } from "effect";
import type * as Eip1193 from "../transport/Eip1193.ts";
import { type Wallet, Wallets } from "./service.ts";
import { of } from "./sources.ts";

const ANNOUNCE = "eip6963:announceProvider";
const REQUEST = "eip6963:requestProvider";
/** The id of `window.ethereum`, listed while no wallet has announced itself. */
const INJECTED = "injected";

/** A wallet, and the object it gave: another object under the same id is a change of the list. */
interface Found {
  readonly wallet: Wallet;
  readonly provider: Eip1193.Provider;
}

const found = (
  provider: Eip1193.Provider,
  info: { readonly id: string; readonly name: string; readonly icon?: unknown },
): Found => ({
  provider,
  wallet: {
    id: info.id,
    name: info.name,
    ...(Predicate.isString(info.icon) ? { icon: info.icon } : {}),
    provider: Effect.succeed(provider),
  },
});

const isProvider = (value: unknown): value is Eip1193.Provider =>
  Predicate.hasProperty(value, "request") && Predicate.isFunction(value.request);

// Anything on the page can dispatch the event: what is not an announcement is left out.
const isAnnouncement = Schema.is(
  Schema.Struct({
    info: Schema.Struct({
      rdns: Schema.String,
      name: Schema.String,
      icon: Schema.optional(Schema.Unknown),
    }),
    provider: Schema.declare(isProvider),
  }),
);

/** What a wallet announced about itself. */
const announced = (event: Event): Found | undefined => {
  const detail: unknown = (event as CustomEvent<unknown>).detail;
  return isAnnouncement(detail)
    ? found(detail.provider, { ...detail.info, id: detail.info.rdns })
    : undefined;
};

const same = (one: Found, other: Found) =>
  one.provider === other.provider &&
  one.wallet.name === other.wallet.name &&
  one.wallet.icon === other.wallet.icon;

type List = ReadonlyArray<Found>;

/** A wallet announced itself: it takes the place it had, or the last one. */
const add =
  (wallet: Found) =>
  (list: List): List => {
    const known = list.find((other) => other.wallet.id === wallet.wallet.id);
    if (known !== undefined) {
      return same(known, wallet) ? list : list.map((other) => (other === known ? wallet : other));
    }
    // `window.ethereum` stood for a wallet without a name: now there is one with a name.
    return [...list.filter((other) => other.wallet.id !== INJECTED), wallet];
  };

/** `window.ethereum`, unless a wallet announced itself. */
const inject =
  (provider: Eip1193.Provider) =>
  (list: List): List =>
    list.length > 0 ? list : [found(provider, { id: INJECTED, name: "Browser wallet" })];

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
            () => announced(event),
            (wallet) => (wallet === undefined ? Effect.void : change(add(wallet))),
          ),
        );
      yield* Effect.acquireRelease(
        Effect.ignore(Effect.try(() => page.addEventListener(ANNOUNCE, onAnnounce))),
        () => Effect.ignore(Effect.try(() => page.removeEventListener(ANNOUNCE, onAnnounce))),
      );
      // The wallets that are there answer before this returns.
      yield* Effect.ignore(Effect.try(() => page.dispatchEvent(new Event(REQUEST))));
      // One turn later, so that a wallet that announces itself in this one is never shown twice.
      yield* Effect.yieldNow.pipe(
        Effect.andThen(
          reading(
            () => (page as { readonly ethereum?: unknown }).ethereum,
            (ethereum) => (isProvider(ethereum) ? change(inject(ethereum)) : Effect.void),
          ),
        ),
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
