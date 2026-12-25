/**
 * A queue in a store of the program: a table, a folder, the storage of a page.
 *
 * ```text
 * safe/<chain>/<safe>/<safeTxHash>/<digits>   a row for each signature, as JSON: the transaction,
 *                                             and that one signature
 * put       the rows that are not there. A row is never written over: two owners who sign at the
 *           same moment both keep theirs, and a false signature takes the place of none
 * get       the rows of a transaction, as one
 * waiting   the rows of a Safe, by transaction, those that were executed too: `Safe.waiting` leaves
 *           them out
 * ```
 *
 * A row that cannot be read is a failure, and is not left out: it may be a payment that waits, or
 * the nonce the next one must not take.
 */
import { Effect, Layer, Schema } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { decodeResult } from "../../internal/codec.ts";
import { SafeQueueError } from "../../internal/safeError.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { hashOf } from "../hash.ts";
import { Row } from "../json.ts";
import type { Entry, Queued } from "../SafeQueue.ts";
import { SafeQueue } from "./service.ts";

type Of = Pick<Entry, "safe" | "chainId">;

/** What starts the keys of a Safe. */
const startOf = ({ safe, chainId }: Of) => `safe/${chainId}/${safe}/`;

/** What tells a signature from any other, of the same owner too. */
const keyOf = (entry: Entry, signed: Entry["confirmations"][number] | undefined) => {
  const digits =
    signed === undefined
      ? "unsigned"
      : hashOf(`${signed.owner}${signed.signature.slice(2)}`.toLowerCase() as Hex.Hex).slice(2, 34);
  return `${startOf(entry)}${entry.safeTxHash}/${digits}`;
};

const decode = decodeResult("a transaction", Schema.fromJsonString(Row));
const encode = Schema.encodeEffect(Schema.fromJsonString(Row));

const failed = (reason: SafeQueueError["reason"], message: string) =>
  new SafeQueueError({ reason, message });

/** What the store refused: its words, and not the value it was given. */
const away = ({ message }: { readonly message: string }, mayHaveIt = false) =>
  new SafeQueueError({
    reason: { _tag: "Unavailable" },
    message: `The store of the queue failed: ${message}`,
    ...(mayHaveIt && { mayHaveIt }),
  });

/** The rows of one transaction as the one entry they are. */
const joined = (rows: ReadonlyArray<Entry>): Entry => ({
  ...rows[0]!,
  confirmations: rows.flatMap(({ confirmations }) => confirmations),
});

/** A queue that lasts as long as the store. */
export const stored: Layer.Layer<SafeQueue, never, KeyValueStore.KeyValueStore> = Layer.effect(
  SafeQueue,
)(
  Effect.map(KeyValueStore.KeyValueStore, (store) => {
    const keysOf = (start: string) =>
      Effect.map(
        Effect.mapError(store.keys, (error) => away(error)),
        (keys) => keys.filter((key) => key.startsWith(start)).toSorted(),
      );

    const row = (key: string): Effect.Effect<ReadonlyArray<Entry>, SafeQueueError> =>
      Effect.flatMap(
        Effect.mapError(store.get(key), (error) => away(error)),
        (text) =>
          // taken out since the keys were read
          text === undefined
            ? Effect.succeed([])
            : Effect.mapBoth(decode(text), {
                onSuccess: (read) => [read],
                onFailure: (cause) =>
                  new SafeQueueError({
                    reason: { _tag: "Unreadable" },
                    message: `The row ${key} of the queue is no transaction of a Safe: ${cause.message}`,
                    cause,
                  }),
              }),
      );

    /** The transactions whose rows start with this. */
    const under = (start: string): Effect.Effect<ReadonlyArray<Entry>, SafeQueueError> =>
      Effect.map(
        Effect.flatMap(keysOf(start), (keys) => Effect.forEach(keys, row, { concurrency: 8 })),
        (rows) => {
          const all = new Map<string, Array<Entry>>();
          for (const entry of rows.flat()) {
            all.set(entry.safeTxHash, [...(all.get(entry.safeTxHash) ?? []), entry]);
          }
          return [...all.values()].map(joined);
        },
      );

    return {
      put: Effect.fnUntraced(function* (entry): Effect.fn.Return<Queued, SafeQueueError> {
        const there = yield* keysOf(`${startOf(entry)}${entry.safeTxHash}/`);
        const { confirmations } = entry;
        const signatures = confirmations.length === 0 ? [undefined] : confirmations;
        const missing = signatures.filter((one) => !there.includes(keyOf(entry, one)));
        for (const one of missing) {
          const text = yield* Effect.mapError(
            encode({ ...entry, confirmations: one === undefined ? [] : [one] }),
            ({ message }) => failed({ _tag: "Refused" }, `This is no transaction: ${message}`),
          );
          yield* Effect.mapError(
            store.set(keyOf(entry, one), text),
            // the rows before this one are kept, and this one may be
            (error) => away(error, true),
          );
        }
        if (there.length === 0) return "Added";
        return missing.length === 0 ? "Unchanged" : "Signed";
      }),
      get: (of) =>
        Effect.flatMap(under(`${startOf(of)}${of.safeTxHash}/`), ([found]) =>
          found === undefined
            ? Effect.fail(
                failed(
                  { _tag: "NotFound" },
                  `No transaction ${of.safeTxHash} of ${of.safe} is in the store of the queue`,
                ),
              )
            : Effect.succeed(found),
        ),
      waiting: (of) => under(startOf(of)),
    };
  }),
);
