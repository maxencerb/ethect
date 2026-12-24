/**
 * What is kept in the `KeyValueStore` of a program, as JSON, each record under a key of its own:
 *
 * ```text
 * walletconnect/relay                 the identity at the relay
 * walletconnect/app/session/<topic>   a session of an app
 * walletconnect/app/leaving/<topic>   a session that is over, whose wallet was not told yet
 * ```
 *
 * One record is written at a time, so two tabs that share a store do not undo each other. A record
 * holds the key of its session, as text: whoever reads the store can use the session.
 */
import { Effect, Option, Schema } from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import { WalletConnectError } from "./errors.ts";

export interface Collection<A> {
  /** The names of the records there are. */
  readonly names: Effect.Effect<ReadonlyArray<string>, WalletConnectError>;
  /** A record, or `undefined` when there is none, or none that reads. */
  readonly get: (name: string) => Effect.Effect<A | undefined, WalletConnectError>;
  readonly set: (name: string, record: A) => Effect.Effect<void, WalletConnectError>;
  readonly remove: (name: string) => Effect.Effect<void, WalletConnectError>;
}

const failed = (what: string) => (cause: unknown) =>
  new WalletConnectError({
    reason: "Storage",
    message: `The KeyValueStore could not ${what} the sessions of WalletConnect`,
    cause,
  });

/** The records under a folder. */
export const collection = <A>(
  store: KeyValueStore,
  folder: string,
  schema: Schema.Codec<A, unknown>,
): Collection<A> => {
  const json = Schema.fromJsonString(schema);
  const decode = Schema.decodeUnknownOption(json);
  const encode = Schema.encodeSync(json);
  return {
    names: store.keys.pipe(
      Effect.map((keys) =>
        keys.flatMap((key) => (key.startsWith(folder) ? [key.slice(folder.length)] : [])),
      ),
      Effect.mapError(failed("list")),
    ),
    get: (name) =>
      store.get(folder + name).pipe(
        Effect.map((text) => Option.getOrUndefined(decode(text))),
        Effect.mapError(failed("read")),
      ),
    set: (name, record) =>
      Effect.mapError(store.set(folder + name, encode(record)), failed("write")),
    remove: (name) => Effect.mapError(store.remove(folder + name), failed("write")),
  };
};
