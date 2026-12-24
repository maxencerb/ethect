import { Option, Schema } from "effect";
import { useSyncExternalStore } from "react";
import { Address, Hash, Tx } from "@ethect/core";

/**
 * A way over the bridge. Its first transaction is all it takes to find where it is: the rest is
 * read from the two chains each time.
 */
const Transfer = Schema.Struct({
  id: Schema.String,
  direction: Schema.Literals(["deposit", "withdrawal"]),
  account: Address.schema,
  /** What moves, as the page shows it: `1.5 ETH`. */
  what: Schema.String,
  /** What the wallet answered. Without it, nobody knows whether something was sent. */
  first: Schema.optionalKey(Tx.pendingSchema),
  /** The transaction on Ethereum that is on its way, for one of its withdrawals. */
  next: Schema.optionalKey(
    Schema.Struct({
      withdrawal: Hash.schema,
      step: Schema.Literals(["prove", "finish"]),
      pending: Tx.pendingSchema,
    }),
  ),
});
export type Transfer = typeof Transfer.Type;

const Text = Schema.fromJsonString(Schema.toCodecJson(Transfer));

// One entry for each transfer: two tabs do not write over each other. The newest id is first.
const PREFIX = "bridge:";
export const newId = () => `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

const read = (): ReadonlyArray<Transfer> =>
  Object.keys(localStorage)
    .filter((key) => key.startsWith(PREFIX))
    .toSorted()
    .toReversed()
    .flatMap((key) => Option.toArray(Schema.decodeUnknownOption(Text)(localStorage.getItem(key))));

let transfers = read();
const listeners = new Set<() => void>();
const changed = () => {
  transfers = read();
  for (const listener of listeners) listener();
};
window.addEventListener("storage", changed);

/** Keeps a transfer, or what is new of it. */
export const keep = (transfer: Transfer) => {
  localStorage.setItem(PREFIX + transfer.id, Schema.encodeSync(Text)(transfer));
  changed();
};

/** Changes a transfer that is kept. One that was removed in the meantime stays removed. */
export const update = (id: string, change: (transfer: Transfer) => Transfer) => {
  const kept = read().find((transfer) => transfer.id === id);
  if (kept) keep(change(kept));
};

export const remove = (id: string) => {
  localStorage.removeItem(PREFIX + id);
  changed();
};

/** The hash of the first transaction, once it is known. A batch has none until it is in a block. */
export const hashOf = ({ first }: Transfer) =>
  first?._tag === "Transactions" ? first.hashes.at(-1) : undefined;

export const all = () => transfers;

export const useTransfers = () =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, all);
