/**
 * What is kept in the `KeyValueStore` of a program, as JSON, each record under a key of its own:
 *
 * ```text
 * walletconnect/relay                          the identity at the relay
 * walletconnect/app/session/<topic>            a session of an app
 * walletconnect/app/leaving/<topic>            one that is over, whose wallet was not told yet
 * walletconnect/app/code/<topic>               a code that waits for a wallet, or that was given up,
 *                                              for its five minutes
 *
 * walletconnect/wallet/relay                   the identity of a wallet at Reown's relay
 * walletconnect/wallet/session/<topic>         a session of a wallet
 * walletconnect/wallet/leaving/<topic>         one that is over, whose app was not told yet
 * walletconnect/wallet/code/<topic>            a code that was read, until its person answers
 * walletconnect/wallet/request/<topic>/<id>    what an app asks, until its time is over
 * walletconnect/wallet/batch/<topic>/<hash>    the calls of an app, written before they are sent
 * ```
 *
 * One record is written at a time, and a session is read again before it is written, under a lock of
 * the tabs, so two of them that share a store do not undo each other. Without Web Locks nothing keeps
 * two programs apart that write the same store at once. A record holds the key of its session, as text: whoever reads
 * the store can use the session.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { Effect, Option, Schema } from "effect";
import { type KeyValueStore, KeyValueStoreError } from "effect/persistence/KeyValueStore";
import { WalletConnectError } from "./errors.ts";

/** A key: text in a store, and `Redacted` as soon as it is read. */
export const Key = Schema.RedactedFromValue(Schema.Uint8ArrayFromHex, { label: "key" });

/**
 * The name of what an app gave an id, among the records of a session. It may be any text: its hash
 * is the name.
 */
export const nameIn = (topic: string, id: string): string =>
  `${topic}/${bytesToHex(sha256(utf8ToBytes(id)))}`;

export interface Collection<A> {
  /** The lock of a record: see `alone`. */
  readonly lockOf: (name: string) => string;
  /** The names of the records there are. */
  readonly names: Effect.Effect<ReadonlyArray<string>, WalletConnectError>;
  /**
   * A record, or `undefined` when there is none. One that does not read is removed: it has a key.
   */
  readonly get: (name: string) => Effect.Effect<A | undefined, WalletConnectError>;
  readonly set: (name: string, record: A) => Effect.Effect<void, WalletConnectError>;
  readonly remove: (name: string) => Effect.Effect<void, WalletConnectError>;
}

/**
 * A failure of a store as it can be shown. What a driver gives as its own cause may hold what was
 * to be written, and that is a key: of it, the name stays, such as `QuotaExceededError`.
 */
export const shown = ({ cause, key, message, method }: KeyValueStoreError): KeyValueStoreError =>
  new KeyValueStoreError({
    method,
    message: cause instanceof Error ? `${message} (${cause.name})` : message,
    ...(key === undefined ? {} : { key }),
  });

const failed = (what: string) => (error: KeyValueStoreError) =>
  new WalletConnectError({
    reason: { _tag: "Storage" },
    message: `The KeyValueStore could not ${what} the sessions of WalletConnect`,
    cause: shown(error),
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
  const remove = (name: string) => Effect.mapError(store.remove(folder + name), failed("write"));
  return {
    lockOf: (name) => folder + name,
    names: store.keys.pipe(
      Effect.map((keys) =>
        keys.flatMap((key) => (key.startsWith(folder) ? [key.slice(folder.length)] : [])),
      ),
      Effect.mapError(failed("list")),
    ),
    get: (name) =>
      store.get(folder + name).pipe(
        Effect.mapError(failed("read")),
        Effect.flatMap((text) => {
          if (text === undefined) return Effect.succeed(undefined);
          return Option.match(decode(text), {
            onNone: () => Effect.as(remove(name), undefined),
            onSome: Effect.succeed,
          });
        }),
      ),
    set: (name, record) =>
      Effect.mapError(store.set(folder + name, encode(record)), failed("write")),
    remove,
  };
};
