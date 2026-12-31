/**
 * What `Tx.sendOnce` keeps, and who may write it.
 *
 * ```text
 * claim(key, text)      nothing is there   writes it, in one step
 *                       something is       gives it, and writes nothing
 *                       while its scope is open, the others who claim the key wait, where a layer can
 *                       make them
 * swap(key, was, text)  `was` is there     puts `text` in its place, or removes it, in one step
 *                       anything else is   does nothing, and says so
 *
 * page      localStorage, and a lock of navigator.locks, which the tabs of a site share. The browser
 *           frees it when a tab closes
 * stored    a KeyValueStore, and a semaphore for each key, shared by users of this service
 * make      the two steps of a program, over a table that its servers share. Nobody waits
 * ```
 */
import { Context, Effect, Layer, RcMap, Scope, Semaphore } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TxOnceError } from "../errors.ts";

interface Service {
  /**
   * Writes `text` under `key` when nothing is there. Gives what was there otherwise, and nothing when it
   * wrote.
   */
  readonly claim: (
    key: string,
    text: string,
  ) => Effect.Effect<string | undefined, TxOnceError, Scope.Scope>;
  /**
   * Puts `text` in the place of `was`, or removes it when there is no `text`. `false`: something else
   * was there, and nothing was done.
   */
  readonly swap: (
    key: string,
    was: string,
    text: string | undefined,
  ) => Effect.Effect<boolean, TxOnceError>;
}

/** The two steps of a store of your own: {@link Once.make}. */
export interface Steps<E1, R1, E2, R2> {
  /**
   * Writes `text` under `key` when nothing is there. Gives what was there: nothing, or `text` itself,
   * says that it wrote. It is one step of the store: of two that come at once, one writes.
   */
  readonly claim: (key: string, text: string) => Effect.Effect<string | null | undefined, E1, R1>;
  /**
   * Puts `text` in the place of `was`, or removes it when `text` is `undefined`. Says whether `was`
   * was there. It is one step too: nothing else is ever replaced.
   */
  readonly swap: (
    key: string,
    was: string,
    text: string | undefined,
  ) => Effect.Effect<boolean, E2, R2>;
}

const failed = (cause: unknown) =>
  new TxOnceError({ message: "What was sent under the key could not be read or written", cause });

/** What holds the lock of a key until its scope closes. One that is cut while it waits takes none. */
const lockOfPage = (key: string): Effect.Effect<void, TxOnceError, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.callback<() => void, TxOnceError>((resume, signal) => {
      try {
        const { locks } = globalThis.navigator ?? {};
        if (locks === undefined) {
          const message =
            "There is no navigator.locks here, so two tabs could pay twice. A browser gives it to a page served over HTTPS, or from localhost";
          return resume(Effect.fail(new TxOnceError({ message, cause: undefined })));
        }
        // the browser holds the lock for as long as this promise is open
        const holding = () => new Promise<void>((free) => resume(Effect.succeed(free)));
        locks
          .request(`@ethect/core/Tx/Once/${key}`, { signal }, holding)
          .catch((cause) => resume(Effect.fail(failed(cause))));
      } catch (cause) {
        resume(Effect.fail(failed(cause)));
      }
    }),
    (free) => Effect.sync(free),
    { interruptible: true },
  );

const page: Service = {
  claim: (key, text) =>
    Effect.andThen(
      lockOfPage(key),
      Effect.try({
        try: () => {
          const there = localStorage.getItem(key) ?? undefined;
          if (there === undefined) localStorage.setItem(key, text);
          return there;
        },
        catch: failed,
      }),
    ),
  // no other tab writes between two lines of this one, and a page that closes finishes them
  swap: (key, was, text) =>
    Effect.try({
      try: () => {
        if (localStorage.getItem(key) !== was) return false;
        if (text === undefined) localStorage.removeItem(key);
        else localStorage.setItem(key, text);
        return true;
      },
      catch: failed,
    }),
};

/** A lock for each key, which is there for as long as somebody holds it or waits for it. */
const lockEach = Effect.map(
  RcMap.make({ lookup: (_key: string) => Semaphore.make(1) }),
  (locks) =>
    (key: string): Effect.Effect<void, never, Scope.Scope> =>
      Effect.flatMap(RcMap.get(locks, key), (turn) =>
        Effect.asVoid(
          Effect.acquireRelease(turn.take(1), () => turn.release(1), { interruptible: true }),
        ),
      ),
).pipe(
  // what a wallet answers late is written once the layer is closed too
  Effect.provideServiceEffect(Scope.Scope, Scope.make()),
);

const over = Effect.fnUntraced(function* (store: KeyValueStore.KeyValueStore) {
  const claims = yield* lockEach;
  // a store reads and writes in two steps: they are one for this service
  const steps = yield* lockEach;
  const step = <A, E>(key: string, use: Effect.Effect<A, E>) =>
    Effect.scoped(Effect.andThen(steps(key), Effect.mapError(use, failed)));
  return {
    claim: (key, text) =>
      Effect.andThen(
        claims(key),
        step(
          key,
          Effect.tap(store.get(key), (there) =>
            there === undefined ? store.set(key, text) : Effect.void,
          ),
        ),
      ),
    swap: (key, was, text) =>
      step(
        key,
        Effect.flatMap(store.get(key), (there) =>
          there === was
            ? Effect.as(text === undefined ? store.remove(key) : store.set(key, text), true)
            : Effect.succeed(false),
        ),
      ),
  } satisfies Service;
});

/**
 * Service: what `Tx.sendOnce` keeps under each key, and who may write it. A key is only ever written
 * over, or freed, by whoever wrote or read what is under it.
 */
export class Once extends Context.Service<Once, Service>()("@ethect/core/Tx/Once") {
  /**
   * A page: `localStorage`, and a lock that all the tabs of the site share. A second tab waits while
   * the wallet asks in the first, and a tab that closes lets it go on.
   *
   * Where the browser refuses its storage, or has no lock, a send fails with a `Tx.OnceError` before
   * anything is signed.
   */
  static readonly page: Layer.Layer<Once> = Layer.succeed(Once)(page);

  /**
   * One shared service over a `KeyValueStore`, such as a folder or a table. Build the layer once.
   * Two builds over one store could both send, even in one process. Use {@link Once.make} then.
   *
   * In a page, use {@link Once.page}: `Wallets.storage` is memory where the browser refuses its
   * storage, and a reload forgets what was paid.
   */
  static readonly stored: Layer.Layer<Once, never, KeyValueStore.KeyValueStore> = Layer.effect(
    Once,
  )(Effect.flatMap(KeyValueStore.KeyValueStore, over));

  /**
   * Several servers, over a store of yours that does each of the two steps at once: a table whose
   * key is unique, Redis. What the steps fail with is the `cause` of a `Tx.OnceError`, and what they
   * need is what the layer needs.
   */
  static readonly make = <E1, R1, E2, R2>(
    steps: Steps<E1, R1, E2, R2>,
  ): Layer.Layer<Once, never, Exclude<R1 | R2, Scope.Scope>> =>
    Layer.effect(Once)(
      Effect.map(Effect.context<R1 | R2>(), (context) => {
        // the scope of a claim is that of the send, and not that of the layer
        const needs = Context.omit(Scope.Scope)(context as Context.Context<R1 | R2 | Scope.Scope>);
        const given = <A, E>(step: Effect.Effect<A, E, R1 | R2>) =>
          Effect.provideContext(Effect.mapError(step, failed), needs as Context.Context<R1 | R2>);
        return {
          claim: (key, text) =>
            Effect.map(given(steps.claim(key, text)), (there) => there ?? undefined),
          swap: (key, was, text) => given(steps.swap(key, was, text)),
        };
      }),
    ) as never;
}
