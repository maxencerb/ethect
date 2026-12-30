import { Array, Result, Schema } from "effect";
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
  first: Schema.optionalKey(Tx.Pending),
  /** The transaction on Ethereum that is on its way, for one of its withdrawals. */
  next: Schema.optionalKey(
    Schema.Struct({
      withdrawal: Hash.schema,
      step: Schema.Literals(["prove", "finish"]),
      pending: Tx.Pending,
    }),
  ),
});
export type Transfer = typeof Transfer.Type;

const Text = Schema.fromJsonString(Schema.toCodecJson(Transfer));

// One entry for each transfer: two tabs do not write over each other. The newest id is first.
const PREFIX = "bridge:";
export const newId = () => `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

/** What this page cannot read, such as what a later version of it kept, with the hash in it. */
export interface Unread {
  readonly id: string;
  readonly hash: string | undefined;
}

const read = () => {
  const keys = Object.keys(localStorage).filter((key) => key.startsWith(PREFIX));
  const [transfers, unread] = Array.partition(keys.toSorted().toReversed(), (key) => {
    const text = localStorage.getItem(key) ?? "";
    return Result.mapError(Schema.decodeResult(Text)(text), (): Unread => ({
      id: key.slice(PREFIX.length),
      hash: /"(0x[0-9a-f]{64})"/i.exec(text)?.[1],
    }));
  });
  return { transfers, unread };
};

let kept = read();
const listeners = new Set<() => void>();
const changed = () => {
  kept = read();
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
  const transfer = read().transfers.find((transfer) => transfer.id === id);
  if (transfer) keep(change(transfer));
};

export const remove = (id: string) => {
  localStorage.removeItem(PREFIX + id);
  changed();
};

/** The hash of the first transaction, once it is known. A batch has none until it is in a block. */
export const hashOf = ({ first }: Transfer) =>
  first?._tag === "Transactions" ? first.hashes.at(-1) : undefined;

export const all = () => kept;

export const useKept = () =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, all);
