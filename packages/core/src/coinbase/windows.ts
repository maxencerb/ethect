/**
 * The popup of the wallet: opened when a request needs it, used again while it is open, and what
 * waits in it when it closes.
 *
 * ```text
 * a page, or a wallet, that is not served over https         fails, and nothing opens
 * use        opens the window, before anything else. It is there already: focused
 *   refused by the browser, somebody listens to `blocked`    waits for `open`, or for `cancel`
 *   refused by the browser, nobody does within a second      fails. The button is most often in what
 *                                                            the page shows once a wallet is asked
 *   asked for again while it opens                           the same window, once it is there
 *   given up while it opens                                  closed as soon as it is there
 *   it has answered all it was asked                         the wallet keeps it 200 ms for another
 *                                                            request, then closes it. It is used again
 *                                                            for 150 ms. Later, another one opens. The
 *                                                            browser refuses, with no click: it is used
 *                                                            again if it is still there after a second
 *   after an answer, it closes before the next request       another one opens for it, in the same way
 *   given up while it waits for the first one to go          fails, and none opens
 * PopupLoaded        the page says who it is, and the requests go out
 * PopupUnload, or the window is gone                         what waits is refused: 4001. A payment
 *                                                            that was posted may be sent: -32603
 * the page fails, and nobody else asks in it                 the window is closed
 * no PopupLoaded after `loadTimeout`                         fails, and the window is closed
 * gone before PopupLoaded    HEAD, the page's own address: may its `Cross-Origin-Opener-Policy`
 *                            have cut the window off? It is named, with its cure. Else 4001
 * ```
 */
import {
  Clock,
  Deferred,
  type Duration,
  Effect,
  Exit,
  Option,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { type Ask, asking } from "../internal/client.ts";
import { asDuration } from "../internal/duration.ts";
import { now } from "../internal/now.ts";
import { failureOf } from "../internal/rejection.ts";
import { notSent } from "../signer/refusals.ts";
import type { Blocked } from "./CoinbaseWallet.ts";
import { type Failure, internal, Left, Refused, rejected, unopened, unsent } from "./failures.ts";
import { type Page, Popup, type Refused as Closed } from "./Popup.ts";
import * as Protocol from "./protocol.ts";
import * as Sealing from "./sealing.ts";

/** How often the page looks whether the window is still there. Nothing tells it. */
const LOOK = "500 millis";

/** How long a request waits for somebody to show the button that opens the popup. */
const LISTENER = "1 second";

/**
 * How long a window that has answered is asked again, in ms. The wallet keeps it for 200: the rest
 * is the way there.
 */
const HEARS = 150;

/** How long a window that has answered may take to close itself. */
const LEAVING = "1 second";

/** How long the page's own server has to say its headers. */
const HEADERS = "5 seconds";

/** A window that is open. Whatever is asked in it fails once it is not. */
export interface Conversation {
  /**
   * Posts a request, once the window is loaded, and waits for its answer. A window that is over
   * says no for the person, except to what `pays` and was posted: that one may be sent. One that
   * `pays` and was not posted says that it was not sent. A window that had answered another request
   * and closed before this one was posted is a `Left`.
   */
  readonly ask: (
    sender: string,
    content: Protocol.Content,
    pays?: boolean,
  ) => Effect.Effect<Protocol.Answer, Failure | Left>;
}

/** A window, and what is known of it from outside. */
interface Opened extends Conversation {
  readonly page: Page;
  /** Closes it: what is asked in it fails with this. */
  readonly end: (failure: Failure) => Effect.Effect<void>;
  /** Runs once it is over. */
  readonly over: Effect.Effect<void>;
  /** How many requests are in it. */
  users: number;
  /**
   * When it last answered. With nothing left to answer, it closes itself soon after. `Infinity`
   * when it has not answered, or did not close: it is there for the next request. A handshake is no
   * answer: the window waits for what comes next.
   */
  answered: number;
}

/** A request the browser refused a window to, until somebody clicks. */
interface Waiting {
  readonly window: Deferred.Deferred<Opened, Failure>;
  /** Why the browser refused, the last time. */
  why: Closed;
}

/** A window that is on its way. */
interface Opening {
  readonly window: Deferred.Deferred<Opened, Failure | Closed>;
  /** Why nobody wants it any more. */
  stopped?: Failure;
}

export interface Windows {
  /**
   * Asks in the window of the wallet: opened for it, or the one that still asks. What the wallet
   * refused is a `Refused`, and leaves the window to the wallet. After a `Left`, `ask` runs again in
   * another window. Any other failure closes it, unless another request is in it.
   */
  readonly use: <A>(
    method: string,
    ask: (window: Conversation) => Effect.Effect<A, Failure | Refused | Left>,
  ) => Effect.Effect<A, Failure>;
  /** Shows the window again, or tries again to open the one a request waits for. */
  readonly show: Effect.Effect<void>;
  readonly blocked: Stream.Stream<Option.Option<Blocked>>;
  /** Closes the window, and gives up what waits for one. */
  readonly end: (failure: Failure) => Effect.Effect<void>;
}

const closed = rejected("The window of Coinbase Wallet was closed before it answered");

/**
 * The same for a payment the wallet was asked for: nobody knows whether the person approved it.
 * What to do then is said by `Tx.Lost`, whose message has this one in it.
 */
const unsure = ({ message }: Failure) =>
  internal(`${message}. If you approved the payment, it may be on its way`);

/** A page reads there that it is the browser: its person can allow the popup. */
const refused = ({ clicked, message }: Closed): Failure => ({
  ...internal(
    clicked === true
      ? message
      : `${message}: open it from a click, or show \`CoinbaseWallet.blocked\``,
  ),
  data: { ...notSent, reason: { _tag: "PopupBlocked" } },
});

/** Whether it is the browser that refused the window. */
const isClosed = (error: Failure | Closed): error is Closed => "_tag" in error;

/** The hosts of this machine. */
const isLocal = (host: string) =>
  ["localhost", "127.0.0.1", "[::1]"].includes(host) || host.endsWith(".localhost");

/** The address to open, if nobody on the way can answer in place of the wallet. */
const addressOf = (url: string): Effect.Effect<URL, Failure> =>
  Effect.try({
    try: () => Protocol.address(new URL(url)),
    catch: () => unopened(`The address of the wallet is not a URL: ${url}`),
  }).pipe(
    Effect.filterOrFail(
      ({ hostname, protocol }) =>
        protocol === "https:" || (protocol === "http:" && isLocal(hostname)),
      ({ origin }) =>
        unopened(
          `The address of the wallet is not on https: ${origin}. Whoever is on the network could answer in its place`,
        ),
    ),
  );

/** The policies that leave a window the page opened its opener. */
const sharing = ["", "unsafe-none", "same-origin-allow-popups"];

/** The policy of this page, asked of its own server, when it may be what cut a popup off. */
const cutting = Effect.fnUntraced(
  function* (ask: Ask): Effect.fn.Return<string | undefined, unknown> {
    const here = globalThis.location as Location | undefined;
    if (here === undefined) return undefined;
    const { headers } = yield* ask(HttpClientRequest.head(`${here.origin}${here.pathname}`));
    const [said = ""] = (headers["cross-origin-opener-policy"] ?? "").split(";");
    const policy = said.trim();
    return sharing.includes(policy) ? undefined : policy;
  },
  Effect.timeoutOption(HEADERS),
  Effect.map(Option.getOrUndefined),
  Effect.orElseSucceed(() => undefined),
);

export const make = Effect.fnUntraced(function* (options: {
  readonly url: string;
  readonly app: Protocol.App;
  readonly loadTimeout: Duration.Input;
}): Effect.fn.Return<Windows, never, Popup | HttpClient.HttpClient | Scope.Scope> {
  const popup = yield* Popup;
  // its own server may send the page to another address of its own
  const ask = yield* asking((given) => given);
  const scope = yield* Effect.scope;
  const blocked = yield* SubscriptionRef.make(Option.none<Blocked>());
  let listeners = 0;
  /** How many times a request was left with no listener. */
  let alone = 0;
  let current: Opened | undefined;
  let waiting: Waiting | undefined;
  let opening: Opening | undefined;
  /** What waits for a window to go is given up with this. */
  let leaving = Deferred.makeUnsafe<never, Failure>();

  /** Whoever waits for a window gets this one, or the reason there is none. */
  const settle = (exit: Exit.Exit<Opened, Failure>) =>
    Effect.suspend(() => {
      if (waiting === undefined) return Effect.void;
      Deferred.doneUnsafe(waiting.window, exit);
      waiting = undefined;
      return SubscriptionRef.set(blocked, Option.none());
    });

  /** Whoever waits for a window, for the one that opens now, or for one to go, gets none. */
  const stop = (failure: Failure) =>
    Effect.suspend(() => {
      if (opening !== undefined) opening.stopped = failure;
      Deferred.doneUnsafe(leaving, Effect.fail(failure));
      leaving = Deferred.makeUnsafe();
      return settle(Exit.fail(failure));
    });

  /** Opens the window now, or fails with why the browser refuses. */
  const start = Effect.fnUntraced(function* (
    mine: Opening,
  ): Effect.fn.Return<Opened, Failure | Closed> {
    // In the click: nothing here waits.
    yield* Sealing.available;
    const url = yield* addressOf(options.url);
    const timeout = asDuration(options.loadTimeout);
    if (Option.isNone(timeout)) {
      return yield* Effect.fail(unopened("The loadTimeout of the wallet is not a duration"));
    }
    const loaded = Deferred.makeUnsafe<string>();
    const ready = Deferred.makeUnsafe<void>();
    const over = Deferred.makeUnsafe<never, Failure>();
    /** What is asked in this window, for as long as it is there. */
    const answers = new Map<string, Deferred.Deferred<Protocol.Answer, Failure>>();
    const own = yield* Scope.fork(scope);

    const end = (failure: Failure) =>
      Effect.suspend(() => {
        if (Deferred.isDoneUnsafe(over)) return Effect.void;
        // first: whoever waited in it goes on in this very turn, and may ask for a window
        if (current === opened) current = undefined;
        Deferred.doneUnsafe(over, Effect.fail(failure));
        return Scope.close(own, Exit.void);
      }).pipe(Effect.uninterruptible);
    const receive = (message: unknown) => {
      if (Protocol.isUnload(message)) return void Effect.runFork(end(closed));
      if (Protocol.isLoaded(message)) {
        return void Deferred.doneUnsafe(loaded, Effect.succeed(message.id));
      }
      const answer = Protocol.answer(message);
      const asked = answer && answers.get(answer.to);
      if (answer === undefined || asked === undefined) return;
      Deferred.doneUnsafe(
        asked,
        Option.match(answer.answer, {
          onSome: Effect.succeed,
          onNone: () => Effect.fail(internal("The wallet answered what is not of its protocol")),
        }),
      );
    };
    const page = yield* popup.open(url, receive).pipe(
      Scope.provide(own),
      Effect.onError(() => Scope.close(own, Exit.void)),
    );
    if (mine.stopped !== undefined) {
      yield* Scope.close(own, Exit.void);
      return yield* Effect.fail(mine.stopped);
    }

    const opened: Opened = {
      page,
      end,
      over: Effect.ignore(Deferred.await(over)),
      users: 0,
      answered: Infinity,
      ask: (sender, content, pays = false) => {
        let posted = false;
        const why = (failure: Failure): Failure | Left => {
          if (!posted && failure === closed && opened.answered < Infinity) return new Left();
          if (!pays) return failure;
          return posted ? unsure(failure) : unsent(failure);
        };
        const ended = Effect.mapError(Deferred.await(over), why);
        const answered = Effect.gen(function* () {
          yield* Deferred.await(ready);
          const id = crypto.randomUUID();
          const answer = Deferred.makeUnsafe<Protocol.Answer, Failure>();
          answers.set(id, answer);
          const request = Protocol.request(id, sender, content, yield* Clock.currentTimeMillis);
          // it may go without a word
          if (yield* page.closed) return yield* Effect.fail(why(closed));
          posted = true;
          yield* page.post(request);
          const said = yield* Deferred.await(answer);
          if (!("handshake" in content)) opened.answered = yield* now;
          return said;
        });
        return Effect.raceFirst(ended, answered);
      },
    };
    const before = current;
    current = opened;
    // it has answered: nobody waits in it
    if (before !== undefined) yield* before.end(closed);

    // In the scope of the layer: it closes that of the window, and is not closed by it.
    const greeting = Deferred.await(loaded).pipe(
      Effect.flatMap((id) => page.post(Protocol.introduction(id, options.app))),
      Effect.andThen(Deferred.succeed(ready, undefined)),
      Effect.timeoutOrElse({
        duration: timeout.value,
        orElse: () => end(unopened(`The wallet did not load in its popup: ${url.origin}`)),
      }),
    );
    const looking = Effect.sleep(LOOK).pipe(
      Effect.andThen(page.closed),
      Effect.repeat({ until: (gone) => gone }),
      Effect.andThen(
        Effect.suspend(() =>
          Deferred.isDoneUnsafe(loaded) ? Effect.succeed(undefined) : cutting(ask),
        ),
      ),
      Effect.flatMap((policy) =>
        end(
          policy === undefined
            ? closed
            : unopened(
                `The popup of the wallet was gone before it loaded. It was closed, or the header of this page cut it off, "Cross-Origin-Opener-Policy: ${policy}": then serve it with "same-origin-allow-popups"`,
              ),
        ),
      ),
    );
    yield* Effect.all([greeting, looking], { concurrency: "unbounded", discard: true }).pipe(
      Effect.raceFirst(Deferred.await(over)),
      Effect.ignore,
      Effect.forkIn(scope),
    );
    yield* settle(Exit.succeed(opened));
    return opened;
  });

  /** One window at a time: asked for again while it opens, it is the same one. */
  const attempt: Effect.Effect<Opened, Failure | Closed> = Effect.suspend(() => {
    if (opening !== undefined) return Deferred.await(opening.window);
    const mine: Opening = { window: Deferred.makeUnsafe() };
    opening = mine;
    return Effect.onExit(start(mine), (exit) =>
      Effect.sync(() => {
        opening = undefined;
        Deferred.doneUnsafe(mine.window, exit);
      }),
    ).pipe(Effect.uninterruptible);
  });

  /**
   * Nobody shows the button. Somebody has a moment to, or what waits for it would wait for ever.
   */
  const unheard = Effect.suspend(() => {
    if (waiting === undefined || listeners > 0) return Effect.void;
    const mine = ++alone;
    return Effect.sleep(LISTENER).pipe(
      Effect.andThen(
        Effect.suspend(() =>
          mine === alone && listeners === 0 && waiting !== undefined
            ? stop(refused(waiting.why))
            : Effect.void,
        ),
      ),
      Effect.forkIn(scope),
    );
  });

  /** Waits for somebody to click on the button. */
  const click = (method: string, why: Closed): Effect.Effect<Opened, Failure> =>
    Effect.suspend(() => {
      if (waiting !== undefined) return Deferred.await(waiting.window);
      const mine: Waiting = { window: Deferred.makeUnsafe<Opened, Failure>(), why };
      waiting = mine;
      const still = <A>(effect: Effect.Effect<A>) =>
        Effect.suspend(() => (waiting === mine ? Effect.asVoid(effect) : Effect.void));
      const show = (refusal: Closed): Effect.Effect<void> =>
        Effect.suspend(() => {
          mine.why = refusal;
          return SubscriptionRef.set(
            blocked,
            Option.some({
              method,
              message: refusal.message,
              open: still(
                Effect.catch(Effect.asVoid(attempt), (error) =>
                  // the page draws it again when there is something new to say
                  isClosed(error) && error.message !== mine.why.message ? show(error) : Effect.void,
                ),
              ),
              cancel: still(stop(rejected("The popup of the wallet was not opened"))),
            }),
          );
        });
      return show(why).pipe(Effect.andThen(unheard), Effect.andThen(Deferred.await(mine.window)));
    });

  /** Waits for a window that has answered to go. One that does not is there for the next request. */
  const leave = (window: Opened) =>
    Effect.suspend(() => Effect.raceFirst(Deferred.await(leaving), window.over)).pipe(
      Effect.timeoutOption(LEAVING),
      Effect.andThen(Effect.sync(() => void (window.answered = Infinity))),
    );

  /** Whether a window still hears what it is asked now. */
  const hears = ({ answered, users }: Opened) =>
    Effect.map(now, (at) => users > 0 || at - answered < HEARS);

  /** The window of the wallet: the one that is there, or a new one. */
  const open: (method: string) => Effect.Effect<Opened, Failure> = Effect.fnUntraced(
    function* (method): Effect.fn.Return<Opened, Failure> {
      const there = current;
      if (there !== undefined && (yield* there.page.closed)) yield* there.end(closed);
      else if (there !== undefined && (yield* hears(there))) {
        return yield* Effect.as(there.page.focus, there);
      }
      return yield* Effect.catch(attempt, (failure) => {
        if (!isClosed(failure)) return Effect.fail(failure);
        return current === undefined
          ? click(method, failure)
          : Effect.andThen(leave(current), open(method));
      });
    },
  );

  const use: Windows["use"] = (method, ask) =>
    Effect.flatMap(open(method), (window) => {
      window.users++;
      return Effect.onExit(ask(window), (exit) => {
        const others = --window.users;
        if (others > 0 || Exit.isSuccess(exit)) return Effect.void;
        const error = failureOf(exit.cause, "The page failed while the wallet was asked");
        if (error instanceof Refused) return Effect.void;
        return window.end(error instanceof Left ? closed : error);
      });
    }).pipe(
      Effect.catch((error) => {
        if (error instanceof Left) return use(method, ask);
        return Effect.fail(error instanceof Refused ? error.failure : error);
      }),
    );

  return {
    use,
    show: Effect.suspend(() => {
      if (current !== undefined) return current.page.focus;
      return waiting === undefined ? Effect.void : Effect.ignore(attempt);
    }),
    blocked: Stream.unwrap(
      Effect.acquireRelease(
        Effect.sync(() => {
          listeners++;
        }),
        () =>
          Effect.suspend(() => {
            listeners--;
            return unheard;
          }),
      ).pipe(Effect.as(SubscriptionRef.changes(blocked))),
    ),
    end: (failure) =>
      Effect.andThen(
        stop(failure),
        Effect.suspend(() => current?.end(failure) ?? Effect.void),
      ),
  };
});
