/**
 * The app under test: the layers a page would build, over whichever wallets and storage it is
 * given.
 */
import { Block, Connection, Signer } from "@ethect/core";
import { Effect, Layer } from "effect";
import { KeyValueStore } from "effect/persistence";
import { reach, Setting } from "./Setting.ts";

const STORED = "connection";

/** Remembers the connection, as an app does for its next visit. */
export const remember = Effect.gen(function* () {
  const store = yield* KeyValueStore.KeyValueStore;
  yield* store.set(STORED, Connection.toJson(yield* Connection.get));
});

/** The connection of the last visit, not confirmed by the wallet yet. */
const connection = Layer.unwrap(
  Effect.gen(function* () {
    const store = yield* KeyValueStore.KeyValueStore;
    const initial = Connection.fromJson(yield* store.get(STORED));
    // A wallet that wakes up with the page may take longer to answer than on a machine at rest.
    return Connection.layer({ initial, reconnectTimeout: "10 seconds" });
  }),
);

/** Reads go to the app's own node, on the home chain. */
const node = Layer.unwrap(Setting.useSync(({ home }) => reach(home)));

/** How long a plan waits for a wallet to say what it can do. */
export const PATIENCE = "3 seconds";

/** Blocks come as fast as transactions do: they are asked for often. */
const pace = Layer.succeed(Block.Interval)("100 millis");

export const layer = Signer.connected({ capabilitiesRequestTimeout: PATIENCE }).pipe(
  Layer.provideMerge(connection),
  Layer.provideMerge(node),
  Layer.provideMerge(pace),
);
