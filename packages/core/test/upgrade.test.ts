import { readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Coinbase from "../src/coinbase/kept.ts";
import { Address, Connection, Tx } from "../src/index.ts";
import { SafeQueue } from "../src/safe.ts";

// A site is updated while its visitors have in their browser, and its server in its tables, what the
// release before wrote. The published alpha.13 wrote these. What a later one reads of them only in part
// is lost to whoever updates. What `Tx.sendOnce` keeps has a file of its own: tx/onceVersions.test.ts.

const stored: {
  readonly connections: Record<string, { cookie: string; json: string; is: Connection.State }>;
  readonly payments: Record<string, object>;
  readonly coinbase: Record<string, object>;
  readonly queue: Record<string, object>;
} = JSON.parse(readFileSync(new URL("./fixtures/storedByAlpha13.json", import.meta.url), "utf8"));

/** A store with these records, each as JSON. */
const filled = Effect.fnUntraced(function* (records: Record<string, object>) {
  const store = yield* KeyValueStore.KeyValueStore;
  for (const [key, record] of Object.entries(records))
    yield* store.set(key, JSON.stringify(record));
  return store;
});

/** All that a store has. */
const recordsOf = Effect.fnUntraced(function* (store: KeyValueStore.KeyValueStore) {
  const records: Record<string, unknown> = {};
  for (const key of yield* store.keys) records[key] = JSON.parse((yield* store.get(key)) ?? "null");
  return records;
});

describe("what alpha.13 stored", () => {
  for (const [name, { cookie, is, json }] of Object.entries(stored.connections)) {
    it(`a connection, ${name}: from its cookie and from its text`, () => {
      assert.deepStrictEqual(Connection.fromCookie(cookie), is);
      assert.deepStrictEqual(Connection.fromJson(json), is);
    });
  }

  for (const [name, payment] of Object.entries(stored.payments)) {
    it.effect(`a payment ${name}: all of it`, () =>
      Effect.gen(function* () {
        const pending = yield* Effect.fromOption(yield* Tx.fromJson(JSON.stringify(payment)));
        assert.deepStrictEqual(JSON.parse(Tx.toJson(pending)), payment);
      }),
    );
  }

  it.effect("the session with Coinbase Wallet: the user does not connect again", () =>
    Effect.gen(function* () {
      const store = yield* filled(stored.coinbase);
      const [key] = Object.keys(stored.coinbase);
      const kept = yield* Coinbase.make(key!, Coinbase.none(1), () => {});
      assert.isDefined(kept.now().keys);
      // written again, it has the version that alpha.13 did not write
      yield* kept.update((session) => session);
      assert.deepStrictEqual(yield* recordsOf(store), {
        [key!]: { v: 1, ...stored.coinbase[key!] },
      });
    }).pipe(Effect.provide(KeyValueStore.layerMemory)),
  );

  it.effect("the queue of a Safe: each signature that the owners gave", () => {
    const queue = <A, E>(use: (queue: SafeQueue.SafeQueue["Service"]) => Effect.Effect<A, E>) =>
      Effect.provide(SafeQueue.SafeQueue.use(use), SafeQueue.stored);
    return Effect.gen(function* () {
      yield* filled(stored.queue);
      const safe = Address.makeUnsafe(`0x${"aa".repeat(19)}a3`);
      const [entry] = yield* queue((queue) => queue.waiting({ safe, chainId: 1 }));
      assert.lengthOf(entry!.confirmations, 2);
      const again = Effect.gen(function* () {
        yield* queue((queue) => queue.put(entry!));
        return yield* recordsOf(yield* KeyValueStore.KeyValueStore);
      });
      assert.deepStrictEqual(yield* Effect.provide(again, KeyValueStore.layerMemory), stored.queue);
    }).pipe(Effect.provide(KeyValueStore.layerMemory));
  });
});
