/**
 * The wallet interface of an app, over what the app was given.
 *
 * ```text
 * the state      one value, never torn. Each change of a part reads the connection anew: a wallet that is
 *                connected is not one that is still asked, whichever is heard of first
 * asking         what the wallets are asked, see `asking.ts`
 * places         the buttons and the lists of the page, see `places.ts`
 *
 * connect        Connected        at once
 *                Reconnecting     once that has ended
 *                in a wallet      asks it. There is no list
 *                else             opens the list, and waits
 *                                 connected                          the account
 *                                 closed, and no wallet is asked     Signer.Rejected
 *                                 the last one asked said no         Signer.Rejected, once it is closed
 *                                 interrupted                        closes the list it opened, unless
 *                                                                    another program waits for it
 * ```
 */
import {
  Array as Arr,
  Effect,
  Fiber,
  Layer,
  Option,
  type Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import { Query } from "effect/ui";
import { BrowserHost } from "effect/ui/html";
import { type Chain, Connection, Signer, Transport, Wallets } from "@ethect/core";
import type { ElementOptions, Needs, Options, Services } from "../WalletUi.ts";
import * as Asking from "./asking.ts";
import { GetBalance } from "./balances.ts";
import { GetCapabilities } from "./capabilities.ts";
import { commands } from "./commands.ts";
import { type Network, type Panel, type Profile, start, type State } from "./data.ts";
import { addInPage, addInShadow, inShadow } from "./drawing.ts";
import { changed, type Kept, settled } from "./kept.ts";
import * as Places from "./places.ts";
import { askedOf, heldOf, hostOf } from "./reading.ts";
import { WalletUi } from "./service.ts";
import { drawAll } from "./tag.ts";

const networkOf = (chain: Chain.Chain): Network => {
  const [explorer] = chain.explorers ?? [];
  return {
    id: chain.id,
    name: chain.name,
    ...(chain.icon !== undefined && { icon: chain.icon }),
    symbol: chain.nativeCurrency.symbol,
    decimals: chain.nativeCurrency.decimals,
    ...(explorer !== undefined && { explorer: explorer.url.replace(/\/+$/, "") }),
    isTest: chain.testnet === true,
  };
};

/** One of each `id`, the first, which is the one that is asked. An app may list a wallet twice by hand. */
const listOf = (wallets: ReadonlyArray<Wallets.Wallet>) =>
  Arr.dedupeWith(wallets, (one, other) => one.id === other.id).map(Wallets.info);

const refused = new Signer.Rejected({ message: "The user connected no wallet" });

/** Whether a program can show something: there is no page on a server. */
const hasPage = () => (globalThis.document as Document | undefined) !== undefined;

const make = Effect.fnUntraced(function* <R = never>(
  profile: Options<R>["profile"],
  /**
   * Puts a button on the page that draws nothing but its panels, until the scope closes. With none, the
   * components of the app are all there is.
   */
  add?: Effect.Effect<Element, never, WalletUi | GetBalance | GetCapabilities | Scope.Scope>,
) {
  const connection = yield* Connection.Connection;
  const wallets = yield* Wallets.Wallets;
  const chains = yield* Transport.Chains;
  const context = yield* Effect.context<Needs | R>();
  const scope = yield* Effect.scope;

  // --- the state ----------------------------------------------------------------

  /** What was found of each account. One that is looked for is here too, as one that has nothing. */
  const profiles = new Map<string, Profile | null>();
  const kept = yield* SubscriptionRef.make<Kept>({
    state: changed(start(yield* connection.get), {
      wallets: listOf(yield* wallets.get),
      more: wallets.more === undefined ? "none" : "available",
      networks: chains.all.map(networkOf),
    }),
    shown: undefined,
    mover: undefined,
    places: [],
  });
  const now = () => SubscriptionRef.getUnsafe(kept);
  const update = (change: (before: Kept) => Kept = (before) => before) =>
    SubscriptionRef.updateSomeEffect(kept, (before) =>
      Effect.map(connection.get, (state) => {
        const address = heldOf(state)?.accounts[0];
        const known = address === undefined ? undefined : profiles.get(address);
        const next = settled(change(before), state, known ?? null);
        return next === before ? Option.none() : Option.some(next);
      }),
    );
  const set = (change: Partial<State>, more: Partial<Kept> = {}) =>
    update((before) => ({ ...before, ...more, state: changed(before.state, change) }));

  /** Looks once for the name and the picture of the account that is there. */
  const introduce = Effect.suspend(() => {
    const address = heldOf(now().state.connection)?.accounts[0];
    if (profile === undefined || address === undefined || profiles.has(address)) return Effect.void;
    profiles.set(address, null);
    return Effect.provideContext(profile(address), context).pipe(
      Effect.flatMap(({ name, picture }) => {
        profiles.set(address, { address, ...(name && { name }), ...(picture && { picture }) });
        return update();
      }),
      Effect.ignoreCause,
      Effect.forkIn(scope),
    );
  });

  const asking = yield* Asking.make({ connection, wallets, chains, now, set });
  const places = yield* Places.make({
    kept,
    update,
    left: asking.leave,
    ...(add && { add: Effect.suspend(() => Effect.provideService(add, WalletUi, ui)) }),
  });

  const following = Effect.fnUntraced(function* <A>(
    changes: Stream.Stream<A>,
    then: (change: A) => Effect.Effect<unknown>,
  ) {
    yield* Effect.forkScoped(Stream.runForEach(changes, then), { startImmediately: true });
  });
  yield* following(connection.changes, () =>
    update().pipe(Effect.andThen(asking.arrived), Effect.andThen(introduce)),
  );
  yield* following(wallets.changes, (list) => set({ wallets: listOf(list) }));
  /** Says what waits, once the place of the page that shows it knows that it does. */
  const say = (change: Partial<State>, more?: Partial<Kept>) =>
    Effect.andThen(places.lead(changed(now().state, change)), set(change, more));
  yield* following(connection.waiting, (waiting) =>
    Effect.suspend(() =>
      say(asking.heard(waiting), {
        shown: Option.getOrUndefined(Option.flatMap(waiting, ({ shows }) => shows)),
      }),
    ),
  );

  const changesOf = <A>(read: (state: State) => A) =>
    SubscriptionRef.changes(kept).pipe(
      Stream.map(({ state }) => read(state)),
      Stream.changes,
    );
  yield* following(
    changesOf(Places.isToPress).pipe(
      Stream.switchMap((isIt) => (isIt ? Stream.fromEffect(places.hold) : Stream.empty)),
    ),
    () => Effect.void,
  );

  // --- for a program --------------------------------------------------------------

  /** The connection, once there is one, or a refusal, once nothing can bring one. */
  const answer = (isLeft: (now: Kept) => boolean) =>
    SubscriptionRef.changes(kept).pipe(
      Stream.map((now) => {
        const { state } = now;
        if (state.connection._tag === "Connected") return Option.some(state.connection);
        const isComing = state.connection._tag === "Reconnecting" || askedOf(state) !== undefined;
        return isComing || isLeft(now) ? undefined : Option.none();
      }),
      Stream.filter((ended) => ended !== undefined),
      Stream.runHead,
      Effect.map(Option.flatten),
    );

  const inHost = Effect.fnUntraced(function* (host: string) {
    // It may be asked since the page opened: asked again, it would show another window.
    const isAsked = askedOf(now().state) !== undefined;
    // by the button, or by another program: what it answers them is for this one as well
    const isPicked = isAsked && now().state.picked?.failure === null;
    const first = isAsked ? yield* answer(() => false) : Option.none();
    const { connection: state } = now().state;
    const saidNo = isAsked && state._tag === "Disconnected" && state.left === host;
    if (Option.isSome(first) || isPicked || saidNo) return first;
    yield* asking.pick(host);
    // no list shows why it failed
    return yield* Effect.ensuring(
      answer(() => false),
      asking.leave,
    );
  });

  const inList = Effect.raceFirst(
    places.awaited((at) => answer((now) => Places.hasList(now, at))),
    // a page that has none of our components may ask a wallet by itself
    answer(() => true),
  );

  /** Runs for as long as somebody waits for it, and no longer than the layer. */
  const owned = <A, E>(work: Effect.Effect<A, E>) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.flatMap(Effect.forkIn(restore(work), scope, { startImmediately: true }), (fiber) =>
        Effect.onInterrupt(restore(Fiber.join(fiber)), () => Fiber.interrupt(fiber)),
      ),
    );

  const connect = Effect.gen(function* () {
    const before = yield* connection.get;
    const state = before._tag === "Reconnecting" ? yield* connection.reconnect : before;
    if (state._tag === "Connected") return state;
    if (!hasPage()) return yield* refused;
    const host = hostOf(now().state);
    const connected = yield* host === undefined ? inList : inHost(host.id);
    return yield* Option.match(connected, {
      onNone: () => Effect.fail(refused),
      onSome: Effect.succeed,
    });
  });

  const open = (panel: Panel) =>
    Effect.suspend(() => {
      const { state } = now();
      if (!hasPage()) return Effect.void;
      if (heldOf(state.connection) !== undefined) return places.open(panel);
      const host = hostOf(state);
      if (host === undefined) return places.open("wallets");
      return askedOf(state) === undefined ? asking.pick(host.id) : Effect.void;
    });

  // --- the service --------------------------------------------------------------------

  const { more } = wallets;
  const loadMore = Effect.suspend(() => {
    const { state } = now();
    if (more === undefined || state.more === "none" || state.more === "loading") return Effect.void;
    const loaded = more.pipe(
      Effect.as("none" as const),
      Effect.catchCause((cause) =>
        Effect.as(
          Effect.logWarning("The rest of the wallets did not load", cause),
          "failed" as const,
        ),
      ),
      Effect.flatMap((more) => set({ more })),
    );
    return Effect.andThen(set({ more: "loading" }), Effect.forkIn(loaded, scope));
  });

  const ui: WalletUi["Service"] = WalletUi.of({
    connect: owned(connect),
    open: (panel) => Effect.asVoid(open(panel)),
    close: places.close,
    get: Effect.sync(() => now().state),
    changes: changesOf((state) => state),
    code: SubscriptionRef.changes(kept).pipe(Stream.map(Asking.codeOf), Stream.changes),
    pick: asking.pick,
    leave: asking.leave,
    handOver: asking.handOver,
    openApp: asking.openApp,
    openWallet: asking.openWallet,
    dismiss: Effect.suspend(() => {
      const { shown, state } = now();
      const quiet = set({ quiet: state.waiting?.id ?? null });
      // the wallet has no window to answer it in, and nothing would open one any more
      const isLost = shown?._tag === "Window" && !places.hasButton();
      if (!isLost) return quiet;
      // what was closed goes with this, and with whoever closed it
      return Effect.andThen(Effect.forkIn(Effect.ignoreCause(shown.cancel), scope), quiet);
    }),
    remind: Effect.suspend(() => say({ quiet: null })),
    move: (chainId) => Effect.asVoid(asking.move(chainId)),
    settle: asking.settle,
    disconnect: connection.disconnect,
    loadMore: Effect.asVoid(loadMore),
    place: places.place,
  });
  return ui;
});

/** What reads for the components: a node of the app, and the wallet that is connected. */
const reads = Layer.merge(GetBalance.layer, GetCapabilities.layer);

export const layer = <R = never>({ profile, ...look }: Options<R> = {}): Layer.Layer<
  Services,
  never,
  Needs | R
> =>
  commands.pipe(
    Layer.provideMerge(Layer.effect(WalletUi)(make(profile, addInPage(look)))),
    Layer.provideMerge(reads),
  );

/**
 * Layer: what the headless components need. It draws nothing: `WalletUi.connect` and `WalletUi.open` use the
 * list that is on the page, and wait for one that is not there yet. After a second they say so in the log.
 */
export const bare = <R = never>({ profile }: Pick<Options<R>, "profile"> = {}): Layer.Layer<
  Services,
  never,
  Needs | R
> =>
  commands.pipe(
    Layer.provideMerge(Layer.effect(WalletUi)(make(profile))),
    Layer.provideMerge(reads),
  );

/** One for all the tags of a page: it knows when nobody sees them. A server has no page to know of. */
const cache = Layer.suspend(() =>
  hasPage() ? Layer.provide(Query.layer(), BrowserHost.layer()) : Query.layer(),
);

export const element = <R = never>(
  options: ElementOptions<R> = {},
): Layer.Layer<Services | Query.Cache, never, Needs | R> => {
  const service = Effect.gen(function* () {
    const draw = inShadow(options, yield* Query.Cache);
    const ui = yield* make(options.profile, addInShadow(draw));
    if (hasPage()) yield* Effect.provideService(drawAll(draw), WalletUi, ui);
    return ui;
  });
  return commands.pipe(
    Layer.provideMerge(Layer.effect(WalletUi)(service)),
    Layer.provideMerge(Layer.merge(reads, cache)),
  );
};
