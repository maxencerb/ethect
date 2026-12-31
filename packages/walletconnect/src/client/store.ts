/**
 * Where an app keeps its sessions: the `KeyValueStore` of the program, and memory for what that one
 * refuses. The storage of a page may be full of what other scripts of the site wrote, and a phone
 * connects there all the same.
 *
 * ```text
 * the store refuses a write     it is in memory until the program ends, and a warning, once. What was
 *                               there under that key stays, for the other tabs
 * another tab wrote that key    what the tab wrote
 * the store cannot be read      that fails: nobody knows what another tab wrote
 * ```
 *
 * It is for the side of the app alone. A wallet that forgets a request does it twice: see
 * `wallet/requests.ts`.
 */
import { Effect, Layer } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { shown } from "../protocol/store.ts";

/** What the store refused, and what it had under that key by then. */
interface Held {
  readonly text: string;
  readonly was: string | undefined;
}

/** A store, with memory for what it refuses. */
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
        Effect.catch((error) =>
          Effect.flatMap(kept.get(key), (was) => {
            held.set(key, { text, was });
            if (isSaid) return Effect.void;
            isSaid = true;
            return Effect.logWarning(
              "The KeyValueStore refused what WalletConnect keeps: it is in memory, and gone at the next start",
              shown(error),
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

/** Gives a layer the store in context, with memory for what it refuses: one for all that is in it. */
export const tolerant = <A, E, R>(layer: Layer.Layer<A, E, R>) =>
  Layer.provide(
    layer,
    Layer.effect(KeyValueStore.KeyValueStore)(Effect.map(KeyValueStore.KeyValueStore, withMemory)),
  );
