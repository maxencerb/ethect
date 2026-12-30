/**
 * What is kept in the `KeyValueStore` of a program, as JSON, each record under a key of its own:
 *
 * ```text
 * walletconnect/relay                          the identity at Reown's relay
 * walletconnect/relay/<hash>                   the identity at another one, by the hash of its host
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
 * Each record says the version of its form, as `v`. One of another version is left as it is: a page of
 * the next release may be open in another tab, or a release may have been taken back. So whoever adds a
 * field to a record, or changes one, writes the next version: a page that knows nothing of the field
 * would write the record again without it.
 *
 * The first release that writes another version also reads the one before, with a test. Without that,
 * the update of a site or of a wallet disconnects everybody.
 *
 * The identity is 32 bytes, and has no version: written in another way, it would have another name.
 * That release reads the old name first, for the same reason: a relay gives a topic to the identity it
 * was made with, and to no new one.
 *
 * One record is written at a time, and a session is read again before it is written, under a lock of
 * the tabs, so two of them that share a store do not undo each other. Without Web Locks nothing keeps
 * two programs apart that write the same store at once. A record holds the key of its session, as
 * text: whoever reads the store can use the session.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { Effect, Option, Schema } from "effect";
import * as Hex from "effect/encoding/Hex";
import { type KeyValueStore, KeyValueStoreError } from "effect/persistence/KeyValueStore";
import { WalletConnectError } from "./errors.ts";
import * as Read from "./read.ts";

/** A key: text in a store, and `Redacted` as soon as it is read. */
export const Key = Schema.RedactedFromValue(Schema.Uint8ArrayFromHex, { label: "key" });

/**
 * The name of what an app gave an id, among the records of a session, or of what is of one relay. The
 * id may be any text: its hash is the name.
 */
export const nameIn = (folder: string, id: string): string =>
  `${folder}/${Hex.encode(sha256(new TextEncoder().encode(id)))}`;

/**
 * The version of the records that are written, one for all of them. Those of before there was one have
 * its form. Whoever raises it has `collection` read the one before too: see above.
 */
const VERSION = 1;

export interface Collection<A> {
  /** The lock of a record: see `alone`. */
  readonly lockOf: (name: string) => string;
  /** The names of the records there are. */
  readonly names: Effect.Effect<ReadonlyArray<string>, WalletConnectError>;
  /**
   * A record, or `undefined` when there is none, or none that reads. What is no record at all is
   * removed. One that another version of this package may have written is left as it is.
   */
  readonly get: (name: string) => Effect.Effect<A | undefined, WalletConnectError>;
  /** Whether there is a record that this version cannot read: a tab of another one may be at it. */
  readonly isForeign: (name: string) => Effect.Effect<boolean, WalletConnectError>;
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
  const known = Schema.decodeUnknownOption(schema);
  const written = Schema.encodeSync(schema);
  const decode = (text: string): Option.Option<A> => {
    const { v = VERSION, ...record } = Read.fields(Read.json(text));
    return v === VERSION ? known(record) : Option.none();
  };
  const encode = (record: A) => JSON.stringify({ v: VERSION, ...Read.fields(written(record)) });
  const read = (name: string) => Effect.mapError(store.get(folder + name), failed("read"));
  const remove = (name: string) => Effect.mapError(store.remove(folder + name), failed("write"));
  /** Text that does not decode, and is a record all the same: an object. */
  const isOther = (text: string) => {
    const json = Read.json(text);
    return typeof json === "object" && json !== null;
  };
  return {
    lockOf: (name) => folder + name,
    names: store.keys.pipe(
      Effect.map((keys) =>
        keys.flatMap((key) => (key.startsWith(folder) ? [key.slice(folder.length)] : [])),
      ),
      Effect.mapError(failed("list")),
    ),
    get: (name) =>
      Effect.flatMap(read(name), (text) => {
        if (text === undefined) return Effect.succeed(undefined);
        return Option.match(decode(text), {
          onNone: () =>
            Effect.as(
              isOther(text)
                ? Effect.logDebug(
                    `Left as it is: ${folder}${name} does not read. Another version of the app may have written it`,
                  )
                : remove(name),
              undefined,
            ),
          onSome: Effect.succeed,
        });
      }),
    isForeign: (name) =>
      Effect.map(
        read(name),
        (text) => text !== undefined && isOther(text) && Option.isNone(decode(text)),
      ),
    set: (name, record) =>
      Effect.mapError(store.set(folder + name, encode(record)), failed("write")),
    remove,
  };
};
