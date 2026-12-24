/**
 * The calls that were sent for apps (EIP-5792), for as long as their session lasts: an app asks
 * where they stand by the id it knows, and the wallet may have been closed since. A store that takes
 * nothing leaves them known to this program.
 */
import { Effect, Schema } from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import * as Tx from "@ethect/core/Tx";
import { noted } from "../protocol/noted.ts";
import * as Store from "../protocol/store.ts";
import type { Batch, Wallet } from "./service.ts";

const Kept = Schema.Struct({
  id: Schema.String,
  chainId: Schema.Int,
  atomic: Schema.Boolean,
  whole: Schema.Boolean,
  pending: Schema.optionalKey(Tx.pendingSchema),
});

/** The session of a name. */
const topicOf = (name: string) => name.slice(0, name.indexOf("/"));

export const make = (
  store: KeyValueStore,
): Wallet["Service"]["batches"] & {
  /** Forgets those of every session but these. */
  readonly keep: (topics: ReadonlySet<string>) => Effect.Effect<void>;
} => {
  const records = Store.collection(store, "walletconnect/wallet/batch/", Kept);
  const here = new Map<string, Batch>();
  const keptAs = ({ topic }: { readonly topic: string }, id: string) => Store.nameIn(topic, id);
  return {
    get: (session, id) =>
      Effect.suspend(() => {
        const name = keptAs(session, id);
        const known = here.get(name);
        return known === undefined ? records.get(name) : Effect.succeed(known);
      }),
    set: (session, batch) =>
      Effect.suspend(() => {
        const name = keptAs(session, batch.id);
        here.set(name, batch);
        return noted(records.set(name, batch));
      }),
    remove: (session, id) =>
      Effect.suspend(() => {
        const name = keptAs(session, id);
        here.delete(name);
        return noted(records.remove(name));
      }),
    keep: (topics) =>
      Effect.gen(function* () {
        const isOver = (name: string) => !topics.has(topicOf(name));
        for (const name of [...here.keys()].filter(isOver)) here.delete(name);
        for (const name of (yield* records.names).filter(isOver)) yield* records.remove(name);
      }).pipe(noted),
  };
};
