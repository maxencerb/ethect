import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Logger } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { Amount, Call, Eip1193, Tx, Wallets } from "../../src/index.ts";
import { MockProvider, TestSigner } from "../../src/testing.ts";
import { page } from "./page.ts";

/** Writes with one layer and reads with another, as two visits. Gives what was read, and the log. */
const visits = Effect.gen(function* () {
  const logged: Array<unknown> = [];
  const logger = Logger.make(({ logLevel, message }) => {
    logged.push(logLevel, ...[message].flat());
  });
  const store = KeyValueStore.KeyValueStore;
  const read = store.use((kept) => kept.get("session"));
  const first = yield* store
    .use((kept) => kept.set("session", "keys"))
    .pipe(Effect.andThen(read), Effect.provide(Wallets.storage), withLog(logger));
  const second = yield* read.pipe(Effect.provide(Wallets.storage));
  return { first, second, logged };
});
const withLog = (logger: Logger.Logger<unknown, void>) => Effect.provide(Logger.layer([logger]));

/** What a browser gives as `localStorage`. */
const storageOf = (kept: Map<string, string>) => ({
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
});
/** The same, with room for so many characters: more is refused, as a browser does. */
const full = (kept: Map<string, string>, room: number) => ({
  ...storageOf(kept),
  setItem: (key: string, value: string) => {
    if ([...new Map(kept).set(key, value)].flat().join("").length > room) {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    }
    kept.set(key, value);
  },
});
const refused = [
  "Warn",
  "The browser refuses localStorage to this page: nothing is kept for the next visit",
];

describe("Wallets.storage", () => {
  it.effect("is the storage of the page", () =>
    Effect.gen(function* () {
      const kept = new Map<string, string>();
      Object.assign(yield* page, { localStorage: storageOf(kept) });
      assert.deepStrictEqual(yield* visits, { first: "keys", second: "keys", logged: [] });
      assert.deepStrictEqual([...kept], [["session", "keys"]]);
    }),
  );

  it.effect("is memory with a warning when the browser refuses it, or has none", () =>
    Effect.gen(function* () {
      const window = yield* page;
      Object.defineProperty(window, "localStorage", {
        configurable: true,
        get: () => {
          throw new Error("SecurityError");
        },
      });
      assert.deepStrictEqual(yield* visits, { first: "keys", second: undefined, logged: refused });
      Object.defineProperty(window, "localStorage", { value: null });
      assert.deepStrictEqual(yield* visits, { first: "keys", second: undefined, logged: refused });
    }),
  );

  it.effect("fails when the storage is full, and what was there stays", () =>
    Effect.gen(function* () {
      const kept = new Map([["session", "old"]]);
      Object.assign(yield* page, { localStorage: full(kept, 12) });
      yield* Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore;
        const error = yield* Effect.flip(store.set("session", "longer"));
        assert.deepStrictEqual([error._tag, error.method], ["KeyValueStoreError", "set"]);
        assert.strictEqual(yield* store.get("session"), "old");
      }).pipe(Effect.provide(Wallets.storage));
      assert.deepStrictEqual([...kept], [["session", "old"]]);
    }),
  );

  it.effect("a payment that has no room in a full storage is not sent, on any visit", () =>
    Effect.gen(function* () {
      Object.assign(yield* page, { localStorage: full(new Map([["cart", "x"]]), 5) });
      const [, bob] = TestSigner.accounts;
      const Node = Eip1193.layer(MockProvider.make(MockProvider.node()));
      const visit = Tx.sendOnce({ to: bob, value: Amount.ether }, { key: "invoice-7" }).pipe(
        Effect.match({ onSuccess: () => "paid", onFailure: ({ _tag }) => _tag }),
        Effect.provide(Tx.Once.stored.pipe(Layer.provide(Wallets.storage))),
        Effect.provide([Node, TestSigner.layer({ unattended: true })]),
      );
      assert.deepStrictEqual([yield* visit, yield* visit], ["TxOnceError", "TxOnceError"]);
      const wei = yield* Call.balance(bob).pipe(Effect.provide(Node));
      assert.strictEqual(wei, 10_000n * Amount.ether);
    }),
  );

  it.effect("is memory on a server, with nothing to say", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* visits, { first: "keys", second: undefined, logged: [] });
    }),
  );
});
