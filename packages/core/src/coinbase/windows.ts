/**
 * The popup of the wallet: opened when a request needs it, used again while it is open, and what
 * waits in it when it closes.
 *
 * ```text
 * open       the window, before anything else. It is there already: focused
 *   refused by the browser, somebody listens to `blocked`    waits for `open`, or for `cancel`
 *   refused by the browser, nobody does                      fails at once
 * PopupLoaded        the page says who it is, and the requests go out
 * PopupUnload, or the window is gone                         what waits is refused: 4001
 * no PopupLoaded after `loadTimeout`                         fails, and the window is closed
 * gone before PopupLoaded    HEAD, the page's own address: does its `Cross-Origin-Opener-Policy`
 *                            cut the window off? It is named, with its cure. Else 4001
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
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type { Blocked } from "./CoinbaseWallet.ts";
import { type Failure, internal, rejected } from "./failures.ts";
import { type Page, Popup } from "./Popup.ts";
import * as Protocol from "./protocol.ts";

/** How often the page looks whether the window is still there. Nothing tells it. */
const LOOK = "500 millis";

/** How long the page's own server has to say its headers. */
const HEADERS = "5 seconds";

/** A window that is open. Whatever is asked in it fails once it is not. */
export interface Conversation {
  /** Posts a request, once the window is loaded, and waits for its answer. */
  readonly ask: (
    sender: string,
    content: Protocol.Content,
  ) => Effect.Effect<Protocol.Answer, Failure>;
  /** Closes it: what is asked in it fails with this. */
  readonly end: (failure: Failure) => Effect.Effect<void>;
}

/** A window, and what is known of it from outside. */
interface Opened extends Conversation {
  readonly page: Page;
}

/** A request the browser refused a window to, until somebody clicks. */
interface Waiting {
  readonly window: Deferred.Deferred<Opened, Failure>;
}

export interface Windows {
  /** The window of the wallet, for a request: opened, or the one that is there. */
  readonly open: (method: string) => Effect.Effect<Conversation, Failure>;
  readonly blocked: Stream.Stream<Blocked | undefined>;
  /** Closes the window, and gives up what waits for one. */
  readonly end: (failure: Failure) => Effect.Effect<void>;
}

const closed = rejected("The window of the wallet was closed before it answered");
const refused = internal(
  "The browser blocked the popup of the wallet: open it from a click, or show `CoinbaseWallet.blocked`",
);

/** The policies that leave a window the page opened its opener. */
const open = ["", "unsafe-none", "same-origin-allow-popups"];

/** The policy of this page that cuts its popups off, asked of its own server. */
const cutting = Effect.fnUntraced(
  function* (client: HttpClient.HttpClient): Effect.fn.Return<string | undefined, unknown> {
    const here = globalThis.location as Location | undefined;
    if (here === undefined) return undefined;
    const response = yield* client.execute(
      HttpClientRequest.head(`${here.origin}${here.pathname}`),
    );
    const policy = (response.headers["cross-origin-opener-policy"] ?? "").split(";")[0]!.trim();
    return open.includes(policy) ? undefined : policy;
  },
  Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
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
  const client = yield* HttpClient.HttpClient;
  const scope = yield* Effect.scope;
  const blocked = yield* SubscriptionRef.make<Blocked | undefined>(undefined);
  let listeners = 0;
  let current: Opened | undefined;
  let waiting: Waiting | undefined;

  /** Whoever waits for a window gets this one, or the reason there is none. */
  const settle = (exit: Exit.Exit<Opened, Failure>) =>
    Effect.suspend(() => {
      if (waiting === undefined) return Effect.void;
      Deferred.doneUnsafe(waiting.window, exit);
      waiting = undefined;
      return SubscriptionRef.set(blocked, undefined);
    });

  /** Opens the window now, or fails with `undefined` when the browser refuses. */
  const attempt: Effect.Effect<Opened, Failure | undefined> = Effect.gen(function* () {
    // The first thing done, in the click: nothing before it waits.
    const url = yield* Effect.try({
      try: () => Protocol.address(new URL(options.url)),
      catch: () => internal(`The address of the wallet is not a URL: ${options.url}`),
    });
    const loaded = Deferred.makeUnsafe<string>();
    const ready = Deferred.makeUnsafe<void>();
    const over = Deferred.makeUnsafe<never, Failure>();
    const answers = new Map<string, Deferred.Deferred<Protocol.Answer, Failure>>();
    const own = yield* Scope.fork(scope);

    const end = (failure: Failure) =>
      Effect.suspend(() => {
        if (!Deferred.doneUnsafe(over, Effect.fail(failure))) return Effect.void;
        if (current === opened) current = undefined;
        return Scope.close(own, Exit.void);
      }).pipe(Effect.uninterruptible);
    const receive = (message: unknown) => {
      if (Protocol.isUnload(message)) return void Effect.runFork(end(closed));
      if (Protocol.isLoaded(message)) {
        return void Deferred.doneUnsafe(loaded, Effect.succeed(message.id));
      }
      const answer = Protocol.answer(message);
      const asked = answer && answers.get(answer.to);
      if (asked === undefined) return;
      Deferred.doneUnsafe(
        asked,
        Option.match(answer!.answer, {
          onSome: Effect.succeed,
          onNone: () => Effect.fail(internal("The wallet answered what is not of its protocol")),
        }),
      );
    };
    const page = yield* popup.open(url, receive).pipe(
      Scope.provide(own),
      Effect.tapError(() => Scope.close(own, Exit.void)),
      Effect.mapError(() => undefined),
    );

    /** Runs what needs the window for as long as it is open. */
    const within = <A>(effect: Effect.Effect<A, Failure>) =>
      Effect.raceFirst(Deferred.await(over), effect);
    const opened: Opened = {
      page,
      end,
      ask: (sender, content) =>
        Effect.gen(function* () {
          yield* Deferred.await(ready);
          const id = crypto.randomUUID();
          const answer = Deferred.makeUnsafe<Protocol.Answer, Failure>();
          answers.set(id, answer);
          yield* page.post(Protocol.request(id, sender, content, yield* Clock.currentTimeMillis));
          return yield* Effect.ensuring(
            Deferred.await(answer),
            Effect.sync(() => answers.delete(id)),
          );
        }).pipe(within),
    };
    current = opened;

    // In the scope of the layer: it closes that of the window, and is not closed by it.
    const greeting = Deferred.await(loaded).pipe(
      Effect.flatMap((id) => page.post(Protocol.introduction(id, options.app))),
      Effect.andThen(Deferred.succeed(ready, undefined)),
      Effect.timeoutOrElse({
        duration: options.loadTimeout,
        orElse: () => end(internal(`The wallet did not load in its popup: ${url.origin}`)),
      }),
    );
    const looking = Effect.sleep(LOOK).pipe(
      Effect.andThen(page.closed),
      Effect.repeat({ until: (gone) => gone }),
      Effect.andThen(
        Effect.suspend(() =>
          Deferred.isDoneUnsafe(loaded) ? Effect.succeed(undefined) : cutting(client),
        ),
      ),
      Effect.flatMap((policy) =>
        end(
          policy === undefined
            ? closed
            : internal(
                `This page is served with "Cross-Origin-Opener-Policy: ${policy}", which cuts the popup of the wallet off: serve it with "same-origin-allow-popups"`,
              ),
        ),
      ),
    );
    yield* Effect.all([greeting, looking], { concurrency: "unbounded", discard: true }).pipe(
      within,
      Effect.ignore,
      Effect.forkIn(scope),
    );
    yield* settle(Exit.succeed(opened));
    return opened;
  });

  /** Waits for somebody to click, when somebody is there to show the button. */
  const click = (method: string): Effect.Effect<Opened, Failure> =>
    Effect.suspend(() => {
      if (waiting !== undefined) return Deferred.await(waiting.window);
      if (listeners === 0) return Effect.fail(refused);
      const mine: Waiting = { window: Deferred.makeUnsafe<Opened, Failure>() };
      waiting = mine;
      const still = <A>(effect: Effect.Effect<A, unknown>) =>
        Effect.suspend(() => (waiting === mine ? Effect.ignore(effect) : Effect.void));
      return SubscriptionRef.set(blocked, {
        method,
        open: still(attempt),
        cancel: still(settle(Exit.fail(rejected("The popup of the wallet was not opened")))),
      }).pipe(Effect.andThen(Deferred.await(mine.window)));
    });

  return {
    open: (method) =>
      Effect.gen(function* () {
        const there = current;
        if (there !== undefined) {
          if (!(yield* there.page.closed)) return yield* Effect.as(there.page.focus, there);
          yield* there.end(closed);
        }
        return yield* Effect.catch(attempt, (failure) =>
          failure === undefined ? click(method) : Effect.fail(failure),
        );
      }),
    blocked: Stream.unwrap(
      Effect.acquireRelease(
        Effect.sync(() => void listeners++),
        // Nobody shows the button any more: what waits for it would wait for ever.
        () => Effect.suspend(() => (--listeners === 0 ? settle(Exit.fail(refused)) : Effect.void)),
      ).pipe(Effect.as(SubscriptionRef.changes(blocked))),
    ),
    end: (failure) =>
      Effect.andThen(
        settle(Exit.fail(failure)),
        Effect.suspend(() => current?.end(failure) ?? Effect.void),
      ),
  };
});
