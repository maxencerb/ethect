/**
 * Web Locks: a name that one tab of a site holds at a time, and that is free as soon as the tab is
 * closed, however it was closed.
 */
import { Deferred, Effect, Exit, type Scope } from "effect";

/** The locks of this browser. A program that is not a page has none, nor has an old browser. */
export const ofPage = (): LockManager | undefined =>
  (globalThis.navigator as Partial<Navigator> | undefined)?.locks;

/**
 * Asks for a lock, or takes it from whoever has it, until the scope closes. It gives two waits:
 * `got` for the lock, and `lost` for its end, which comes first where a page may not have locks.
 * `release` gives it back at once, in a page that is about to be stopped.
 */
export const request = (
  locks: LockManager,
  name: string,
  steal = false,
): Effect.Effect<
  {
    readonly got: Effect.Effect<void>;
    readonly lost: Effect.Effect<void>;
    readonly release: () => void;
  },
  never,
  Scope.Scope
> =>
  Effect.gen(function* () {
    const got = yield* Deferred.make<void>();
    const lost = yield* Deferred.make<void>();
    const release = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const waiting = new AbortController();
        let release = () => {};
        const held = new Promise<void>((resolve) => (release = resolve));
        const ended = () => void Deferred.doneUnsafe(lost, Exit.void);
        locks
          .request(name, steal ? { steal } : { signal: waiting.signal }, () => {
            Deferred.doneUnsafe(got, Exit.void);
            return held;
          })
          .then(ended, ended);
        return () => {
          waiting.abort();
          release();
        };
      }),
      (release) => Effect.sync(release),
    );
    return { got: Deferred.await(got), lost: Deferred.await(lost), release };
  });

/**
 * Keeps the other tabs out of what goes by this name, until the scope closes, and says whether it
 * does. Without Web Locks it keeps nobody out: a program that is not a page has its store for itself.
 */
export const alone = (name: string): Effect.Effect<boolean, never, Scope.Scope> =>
  Effect.suspend(() => {
    const locks = ofPage();
    return locks === undefined
      ? Effect.succeed(false)
      : Effect.flatMap(request(locks, name), ({ got, lost }) =>
          Effect.raceFirst(Effect.as(got, true), Effect.as(lost, false)),
        );
  });

/** Whether another tab, or this one, has what goes by this name: `alone` would wait for it. */
export const isHeld = (name: string): Effect.Effect<boolean> =>
  Effect.promise(async () => {
    const locks = ofPage();
    try {
      return (await locks?.query())?.held?.some((lock) => lock.name === name) ?? false;
    } catch {
      // a page that may have no locks is alone
      return false;
    }
  });
