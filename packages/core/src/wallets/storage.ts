/**
 * What a page keeps for the next visit: a wallet's session, its keys.
 *
 * ```text
 * no `window`                       memory: a server keeps nothing for one visitor
 * `localStorage` throws, or is null memory, and a warning: the user blocks the data of sites, the
 *                                   page is in a frame without storage of its own, or in the web view
 *                                   of an app that turned it off
 * otherwise                         `localStorage`
 * ```
 */
import { Effect, Layer } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";

/**
 * The storage of the page, for the wallets that keep something for the next visit. Where the
 * browser refuses it, it is memory: the wallets work, and the user connects them again on the next
 * visit.
 */
export const storage: Layer.Layer<KeyValueStore.KeyValueStore> = Layer.unwrap(
  Effect.suspend(() =>
    typeof window === "undefined"
      ? Effect.succeed(KeyValueStore.layerMemory)
      : Effect.try((): Storage | null => window.localStorage).pipe(
          Effect.flatMap(Effect.fromNullishOr),
          Effect.map((kept) => KeyValueStore.layerStorage(() => kept)),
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
