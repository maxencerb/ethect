/**
 * What is on the page: the buttons, the lists, and what says there that the wallet waits. One of them is
 * asked at a time.
 *
 * ```text
 * open(panel)    a button that has a panel open already, else the last one that the person can reach
 *                a list in the page is as good as a button: nothing opens, its title takes the focus
 *                none                 a button is added, that draws nothing but its panels
 *                                     it goes once its panel is closed, and has gone from the screen
 *                none, and the app draws them all by itself
 *                                     the next one that comes. After a second the log says that none did
 * awaited        the list, for a program that waits for what the person does there. Once no program does,
 *                those that were opened for one close, and one that is still to open does not
 * close          the panels that are open, else the last list
 *
 * a panel        is drawn in its button. A menu may hide that button, or take it from the page, with the
 *                press that opened the panel: the panel then opens in the button that is added
 *                a button that goes later goes with its panel: the page is another one
 *
 * lead           one place says what waits in the wallet: the one in the button that has a panel open,
 *                else the same as before, while the person can reach it, else the last that they can
 *                it is looked for again as they come and go, and before the page is told of a request
 * hold           what has to be pressed is where the person can reach it: in the button that is added
 *                when there is no other place. An app whose button does not say it shows it by itself
 * ```
 */
import {
  Clock,
  Deferred,
  Effect,
  Exit,
  Option,
  Queue,
  RcRef,
  type Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import type { Panel, State } from "./data.ts";
import { guard } from "./guard.ts";
import type { Kept, Place } from "./kept.ts";
import { systemOf } from "./phone.ts";
import { canReach, isShown } from "./reach.ts";
import { opensHere, requestOf } from "./reading.ts";
import type { Told } from "./service.ts";

const isButton = ({ what }: Place) => what === "Button";
const isList = ({ what }: Place) => what === "List";
const isRequest = ({ what }: Place) => what === "Request";

/** Whether it is a button that shows a panel, or is about to. */
const isOpen = ({ opening, panel }: Place) => opening !== null || panel !== null;

/** A place is another object after each change: what it is told with stays. */
const isSame = (one: Place) => (other: Place) => one.tell === other.tell;

const isSeen = ({ element }: Place) => canReach(element);

/** Whether the page says that a press on it opens the wallet. */
export const isToPress = (state: State): boolean => {
  const request = requestOf(state);
  return request !== undefined && opensHere(request, systemOf(navigator));
};

/**
 * Whether the person still has the list that was opened at a place. They may have closed it, and opened
 * that of another button.
 */
export const hasList = ({ places }: Kept, at: Place | undefined): boolean =>
  places.some((place) => isOpen(place) || (at !== undefined && isList(at) && isSame(at)(place)));

export const make = Effect.fnUntraced(function* <R>(page: {
  readonly kept: SubscriptionRef.SubscriptionRef<Kept>;
  readonly update: (change: (now: Kept) => Kept) => Effect.Effect<void>;
  /** The last list is gone from the page. */
  readonly left: Effect.Effect<void>;
  /**
   * Puts a button on the page that draws nothing but its panels, until the scope closes. An app that draws
   * its own components has none.
   */
  readonly add?: Effect.Effect<Element, never, R | Scope.Scope>;
}) {
  const { add, kept, left, update } = page;
  const scope = yield* Effect.scope;
  const now = () => SubscriptionRef.getUnsafe(kept);
  const change = (at: Place, to: (place: Place) => Partial<Place>) =>
    update((before) => ({
      ...before,
      places: before.places.map((place) =>
        isSame(at)(place) ? { ...place, ...to(place) } : place,
      ),
    }));
  const close = (at: Place) =>
    Effect.andThen(
      // it may close before it draws what it opened, and has nothing to say then
      change(at, () => ({ opening: null })),
      Effect.sync(() => at.tell({ _tag: "Close" })),
    );

  // --- the button that is added --------------------------------------------------------

  /** The button that was added, while it is there: a program does not take it for one of the app. */
  let extra: Place | undefined;
  const adding = (add: Effect.Effect<Element, never, R | Scope.Scope>) =>
    Effect.gen(function* () {
      const root = yield* add;
      const found = yield* SubscriptionRef.changes(kept).pipe(
        Stream.map(({ places }) => {
          const its = places.filter(({ element }) => (root.shadowRoot ?? root).contains(element));
          const [button, request] = [its.find(isButton), its.find(isRequest)];
          return button && request && { root, button, request };
        }),
        Stream.filter((one) => one !== undefined),
        Stream.runHead,
      );
      const there = Option.getOrThrow(found);
      yield* Effect.acquireRelease(
        Effect.sync(() => (extra = there.button)),
        () => Effect.sync(() => (extra = undefined)),
      );
      return there;
    });
  const added = add && (yield* RcRef.make({ acquire: adding(add) }));

  /** How many programs wait for what the person does in a list. */
  let programs = 0;

  const openAt = (at: Place, panel: Panel, isAwaited: boolean) =>
    Effect.gen(function* () {
      if (isButton(at) && at.panel !== panel) {
        yield* change(at, (before) => ({
          opening: panel,
          isAwaited: isOpen(before) ? before.isAwaited : isAwaited,
        }));
      }
      at.tell({ _tag: "Open", panel });
      return at;
    });

  /** The place for a panel: one that has a panel open already, else the last one that the person can reach. */
  const placeFor = (panel: Panel, going?: Place) => {
    const places = now().places.filter((place) => going === undefined || !isSame(going)(place));
    return (
      places.findLast(isOpen) ??
      places.findLast(
        (place) =>
          // a list in the page has no account to show
          (isButton(place) || (isList(place) && panel === "wallets")) &&
          place.tell !== extra?.tell &&
          isSeen(place),
      )
    );
  };

  /** Opens a panel in the next component that comes. A program that waits for it goes on waiting. */
  const openNext = Effect.fnUntraced(function* (panel: Panel, isAwaited: boolean, going?: Place) {
    for (let tries = 0; ; tries++) {
      const at = placeFor(panel, going);
      if (at !== undefined) return yield* openAt(at, panel, isAwaited);
      if (tries === 10) {
        yield* Effect.logWarning(
          isAwaited
            ? "WalletUi.connect waits for a list of wallets, and no component of this page shows one"
            : `WalletUi has the panel "${panel}" to open, and no component of this page shows it`,
        );
        if (!isAwaited) return undefined;
      }
      yield* Effect.sleep("100 millis");
    }
  });

  /**
   * Opens a panel in the button that is added for it, which stays until it is closed. Gives nothing when
   * none was opened: nobody waits for it any more, or the layer is released. `going`: the place that had it.
   */
  const openAdded = Effect.fnUntraced(function* (panel: Panel, isAwaited: boolean, going?: Place) {
    if (added === undefined) return yield* openNext(panel, isAwaited, going);
    const opened = yield* Deferred.make<Place | undefined>();
    const stays = Effect.gen(function* () {
      const { button: at, root } = yield* RcRef.get(added);
      if (isAwaited && programs === 0) return;
      yield* Deferred.succeed(opened, yield* openAt(at, panel, isAwaited));
      const isThere = ({ places }: Kept) => places.some((one) => isSame(at)(one) && isOpen(one));
      while (isThere(now())) {
        yield* SubscriptionRef.changes(kept).pipe(
          Stream.takeUntil((state) => !isThere(state)),
          Stream.runDrain,
        );
        yield* faded(root);
      }
    });
    const fiber = yield* Effect.forkIn(Effect.scoped(stays), scope);
    fiber.addObserver(() => void Deferred.doneUnsafe(opened, Exit.succeed(undefined)));
    return yield* Deferred.await(opened);
  });

  // --- what says that the wallet waits -------------------------------------------------------

  let leader: Place | undefined;
  const leads = (next: Place | undefined) =>
    Effect.sync(() => {
      if (next?.tell === leader?.tell) return;
      leader?.tell({ _tag: "Leads", leads: false });
      next?.tell({ _tag: "Leads", leads: true });
      leader = next;
    });
  /** The place where the person sees it. */
  const inReach = () => {
    const { places } = now();
    const requests = places.filter(isRequest);
    const open = places.findLast(isOpen);
    return (
      requests.find(({ element }) => open?.element.contains(element)) ??
      requests.find((place) => place.tell === leader?.tell && isSeen(place)) ??
      requests.findLast(isSeen)
    );
  };
  const lead = (state = now().state) =>
    Effect.suspend(() => {
      // out of reach, a word to read is better than none, and a dialog to press is worse
      const last = isToPress(state) ? undefined : now().places.findLast(isRequest);
      return leads(inReach() ?? last);
    });

  const hold = Effect.gen(function* () {
    for (let missed = 0; ; missed++) {
      // a menu may close over it, or a dialog of the page open
      for (let at = inReach(); at !== undefined; at = inReach()) {
        yield* leads(at);
        yield* Effect.sleep("1 second");
      }
      const { places } = now();
      if (places.some(isButton) && !places.some(isRequest)) return;
      if (added !== undefined) {
        yield* leads((yield* RcRef.get(added)).request);
        return yield* Effect.never;
      }
      if (missed === 1) {
        yield* Effect.logWarning(
          "The wallet opens by a press on the page, and no component of this page has the button for it",
        );
      }
      yield* Effect.sleep("1 second");
    }
  }).pipe(Effect.scoped);

  // --- a place -----------------------------------------------------------------------------------

  /** Opens the panel of a button in the one that is added, once it is not on the screen any more. */
  const keep = Effect.fnUntraced(function* (mine: Place) {
    if (added === undefined) return;
    while (isShown(mine.element)) yield* Effect.sleep("100 millis");
    const at = now().places.find(isSame(mine));
    if (at === undefined || at.panel === null || at.tell === extra?.tell) return;
    yield* openAdded(at.panel, at.isAwaited);
    yield* close(at);
  });

  const place = (element: Element, what: Place["what"], open: Stream.Stream<Panel | null>) =>
    Stream.callback<Told>((told) =>
      Effect.gen(function* () {
        let opens = () => {};
        const tell = (one: Told) => {
          if (one._tag === "Open" && its()?.panel === null) opens();
          Queue.offerUnsafe(told, one);
        };
        const mine: Place = {
          element,
          what,
          tell,
          panel: null,
          opening: null,
          isAwaited: false,
        };
        const its = () => now().places.find(isSame(mine));
        let openedAt = -Infinity;
        const remove = Effect.gen(function* () {
          yield* update((before) => ({
            ...before,
            places: before.places.filter((other) => !isSame(mine)(other)),
          }));
          yield* lead();
          if (what === "List" && !now().places.some(isList)) yield* left;
        });
        yield* Effect.acquireRelease(
          update((before) => ({ ...before, places: [...before.places, mine] })),
          () =>
            Effect.gen(function* () {
              const { isAwaited = false, opening = null, panel = null } = its() ?? {};
              const last = opening ?? panel;
              const isNew = (yield* Clock.currentTimeMillis) - openedAt < 1000;
              if (last === null || !(isNew || opening !== null)) return yield* remove;
              // it is open somewhere all along: a program that waits for it is not refused
              yield* openAdded(last, isAwaited, mine).pipe(
                Effect.ensuring(remove),
                Effect.forkIn(scope),
              );
            }),
        );
        yield* lead();
        opens = yield* guard(element, {
          isOpen: () => its()?.panel != null,
          close: () => tell({ _tag: "Close" }),
        });
        yield* open.pipe(
          Stream.tap((panel) =>
            Effect.gen(function* () {
              if (panel !== null && its()?.panel === null) {
                openedAt = yield* Clock.currentTimeMillis;
              }
              yield* change(mine, (before) =>
                // what it had before it was told to open says nothing
                panel === null && before.panel === null
                  ? before
                  : { panel, opening: null, isAwaited: panel !== null && before.isAwaited },
              );
            }),
          ),
          Stream.switchMap((panel) =>
            panel === null ? Stream.empty : Stream.fromEffect(keep(mine)),
          ),
          Stream.runDrain,
        );
      }),
    );

  /** Opens a panel, and gives where. `isAwaited`: a program waits for what the person does there. */
  const open = (panel: Panel, isAwaited = false): Effect.Effect<Place | undefined> =>
    Effect.suspend(() => {
      const at = placeFor(panel);
      return at === undefined ? openAdded(panel, isAwaited) : openAt(at, panel, isAwaited);
    });
  /** Closes the panels that were opened for a program: nobody waits for them any more. */
  const closeAwaited = Effect.suspend(() =>
    Effect.forEach(
      now().places.filter((at) => at.isAwaited && isOpen(at)),
      close,
      { discard: true },
    ),
  );

  return {
    place,
    lead,
    hold,
    /** Whether the app has a button, which can say again what the person closed. */
    hasButton: () => now().places.some((at) => isButton(at) && at.tell !== extra?.tell),
    open,
    /** Opens the list for a program, which waits with `use` for what the person does there. */
    awaited: <A>(use: (at: Place | undefined) => Effect.Effect<A>): Effect.Effect<A> =>
      Effect.acquireUseRelease(
        Effect.sync(() => programs++),
        () => Effect.flatMap(open("wallets", true), use),
        () => Effect.suspend(() => (--programs === 0 ? closeAwaited : Effect.void)),
      ),
    close: Effect.suspend(() => {
      const { places } = now();
      const last = places.findLast(isList);
      const open = places.filter(isOpen);
      return Effect.forEach(open.length > 0 || last === undefined ? open : [last], close, {
        discard: true,
      });
    }),
  };
});

/** Waits for the panel that closes to be gone from the screen. */
const faded = (root: Element) =>
  Effect.promise(async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    // a transition starts with the next drawing of the page
    await frame();
    await frame();
    const moving = root.shadowRoot?.getAnimations() ?? root.getAnimations({ subtree: true });
    await Promise.allSettled(moving.map(({ finished }) => finished));
  });
