/**
 * What a page keeps for the next visit: a wallet's session, its keys.
 *
 * ```text
 * no `window`                       memory: a server keeps nothing for one visitor
 * `localStorage` throws, or is null memory, and a warning: the user blocks the data of sites, the
 *                                   page is in a frame without storage of its own, or in the web view
 *                                   of an app that turned it off
 * otherwise                         `localStorage`
 *   it takes no more                what has no room is in memory, and a warning, once. What was there
 *                                   under that key stays, for the other tabs
 *   another tab wrote that key      what the tab wrote
 * ```
 */
import { Effect, Layer } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";

/** What had no room, and what was in the storage under its key by then. */
interface Held {
  readonly text: string;
  readonly was: string | undefined;
}

/** A storage, with memory for what has no room in it: other scripts of the site may have filled it. */
const withMemory = (kept: KeyValueStore.KeyValueStore): KeyValueStore.KeyValueStore => {
  const held = new Map<string, Held>();
  let isSaid = false;
  const get = (key: string) =>
    Effect.map(kept.get(key), (there) => {
      const mine = held.get(key);
      if (mine === undefined) return there;
      if (there === mine.was) return mine.text;
      held.delete(key);
      return there;
    });
  const keys = Effect.gen(function* () {
    // forgets those that another tab changed
    yield* Effect.forEach([...held.keys()], get);
    return [...new Set([...(yield* kept.keys), ...held.keys()])];
  });
  return KeyValueStore.makeStringOnly({
    get,
    set: (key, text) =>
      kept.set(key, text).pipe(
        Effect.map(() => void held.delete(key)),
        Effect.catch(() =>
          Effect.flatMap(kept.get(key), (was) => {
            held.set(key, { text, was });
            if (isSaid) return Effect.void;
            isSaid = true;
            return Effect.logWarning(
              "The localStorage of this page is full: what a wallet keeps is gone on the next visit",
            );
          }),
        ),
      ),
    remove: (key) => Effect.map(kept.remove(key), () => void held.delete(key)),
    clear: Effect.map(kept.clear, () => held.clear()),
    keys,
    size: Effect.map(keys, ({ length }) => length),
  });
};

/**
 * The storage of the page, for the wallets that keep something for the next visit. Where the
 * browser refuses it, or has no room in it, it is memory: the wallets work, and the user connects them
 * again on the next visit.
 */
export const storage: Layer.Layer<KeyValueStore.KeyValueStore> = Layer.unwrap(
  Effect.suspend(() =>
    typeof window === "undefined"
      ? Effect.succeed(KeyValueStore.layerMemory)
      : Effect.try((): Storage | null => window.localStorage).pipe(
          Effect.flatMap(Effect.fromNullishOr),
          Effect.map((kept) =>
            Layer.effect(KeyValueStore.KeyValueStore)(
              Effect.map(KeyValueStore.KeyValueStore, withMemory),
            ).pipe(Layer.provide(KeyValueStore.layerStorage(() => kept))),
          ),
          Effect.catch(() =>
            Effect.as(
              Effect.logWarning(
                "The browser refuses localStorage to this page: nothing is kept for the next visit",
              ),
              KeyValueStore.layerMemory,
            ),
          ),
        ),
  ),
);
