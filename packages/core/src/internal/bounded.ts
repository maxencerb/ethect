/**
 * A map that holds at most `capacity` entries, and drops the oldest first: the
 * one added longest ago. The keys are kept in a ring, in the order they were
 * added, so the oldest is found at once.
 *
 * A read changes nothing, so it is one `Map.get`. Refreshing an entry on each
 * read, as an LRU does by taking the key out and putting it back, is slow in
 * V8: what was taken out stays in the way of the next lookup until the map is
 * rebuilt, and reading one address again in a full map of 8,192 then costs
 * 6 µs, more than the keccak it saves. Finding the oldest by iterating the map
 * walks past every entry dropped since the last rebuild, 1.4 µs a drop.
 */

/** Entries by key, at most `capacity` of them. */
export interface Bounded<K, V> {
  readonly capacity: number;
  readonly entries: Map<K, V>;
  /** The keys in the order they were added, as a ring once full: `next` is the place of the oldest. */
  readonly order: Array<K>;
  next: number;
}

/** An empty map that holds at most `capacity` entries. */
export const make = <K, V>(capacity: number): Bounded<K, V> => ({
  capacity,
  entries: new Map(),
  order: [],
  next: 0,
});

/** The value of `key`. `undefined` when it is not held. */
export const get = <K, V>(bounded: Bounded<K, V>, key: K): V | undefined =>
  bounded.entries.get(key);

/**
 * Holds `value` under `key`. A key that is new is the newest entry, and the
 * oldest is dropped when the map is full. A key held already keeps its place.
 */
export const set = <K, V>(bounded: Bounded<K, V>, key: K, value: V): void => {
  const { capacity, entries, order } = bounded;
  if (capacity <= 0) return;
  if (!entries.has(key)) {
    if (order.length < capacity) {
      order.push(key);
    } else {
      entries.delete(order[bounded.next]!);
      order[bounded.next] = key;
      bounded.next = (bounded.next + 1) % capacity;
    }
  }
  entries.set(key, value);
};
