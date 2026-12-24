/**
 * The calls that were sent for apps (EIP-5792), for as long as their session lasts: an app asks
 * where they stand by the id it knows, and the wallet may have been closed since.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { Effect, Schema } from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import * as Tx from "@ethect/core/Tx";
import * as Store from "../protocol/store.ts";
import type { Wallet } from "./service.ts";

const Batch = Schema.Struct({
  id: Schema.String,
  pending: Tx.pendingSchema,
  atomic: Schema.Boolean,
  whole: Schema.Boolean,
});

/** An app may take any text as an id: its hash is the name. */
const nameOf = (topic: string, id: string) => `${topic}/${bytesToHex(sha256(utf8ToBytes(id)))}`;

export const make = (
  store: KeyValueStore,
): Wallet["Service"]["batches"] & {
  /** Forgets those of every session but these. */
  readonly keep: (topics: ReadonlySet<string>) => Effect.Effect<void>;
} => {
  const records = Store.collection(store, "walletconnect/wallet/batch/", Batch);
  return {
    get: ({ topic }, id) => records.get(nameOf(topic, id)),
    set: ({ topic }, batch) => records.set(nameOf(topic, batch.id), batch),
    keep: (topics) =>
      records.names.pipe(
        Effect.flatMap((names) =>
          Effect.forEach(
            names.filter((name) => !topics.has(name.slice(0, name.indexOf("/")))),
            records.remove,
            { discard: true },
          ),
        ),
        Effect.catch((error) => Effect.logWarning(error.message, error)),
      ),
  };
};
