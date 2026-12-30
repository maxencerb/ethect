import { assert, describe, it } from "@effect/vitest";
import { Effect, Logger } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { Wallets } from "../../src/index.ts";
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
  clear: () => kept.clear(),
});
/** The same, with room for so many characters: more is refused, as a browser does. */
const full = (kept: Map<string, string>, room: number) => ({
  ...storageOf(kept),
  removeItem: (key: string) => void kept.delete(key),
  setItem: (key: string, value: string) => {
    const others = [...kept].filter(([name]) => name !== key);
    if ([...others, [key, value]].flat().join("").length > room) {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    }
    kept.set(key, value);
  },
  key: (index: number) => [...kept.keys()][index] ?? null,
  get length() {
    return kept.size;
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

  it.effect("keeps what has no room until the page is loaded again, and says so once", () =>
    Effect.gen(function* () {
      const kept = new Map([["cart", "x".repeat(90)]]);
      Object.assign(yield* page, { localStorage: full(kept, 100) });
      assert.deepStrictEqual(yield* visits, {
        first: "keys",
        second: undefined,
        logged: [
          "Warn",
          "The localStorage of this page is full: what a wallet keeps is gone on the next visit",
        ],
      });
      assert.deepStrictEqual([...kept.keys()], ["cart"]);
    }),
  );

  it.effect("has what is kept and what has no room as one, for as long as no tab changes it", () =>
    Effect.gen(function* () {
      const kept = new Map([["cart", "x".repeat(80)]]);
      Object.assign(yield* page, { localStorage: full(kept, 100) });
      yield* Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore;
        yield* store.set("a", "short");
        yield* store.set("b", "x".repeat(20));
        assert.deepStrictEqual(yield* store.keys, ["cart", "a", "b"]);
        assert.strictEqual(yield* store.size, 3);
        // longer than what is there, which stays for the other tabs
        yield* store.set("a", "y".repeat(20));
        assert.strictEqual(yield* store.get("a"), "y".repeat(20));
        assert.strictEqual(kept.get("a"), "short");
        assert.strictEqual(yield* store.size, 3);
        // another tab wrote it since, or removed it
        kept.set("a", "other");
        assert.strictEqual(yield* store.get("a"), "other");
        yield* store.set("a", "y".repeat(20));
        kept.delete("a");
        assert.deepStrictEqual(yield* store.keys, ["cart", "b"]);
        assert.isUndefined(yield* store.get("a"));
        // there is room again
        kept.delete("cart");
        yield* store.set("b", "z".repeat(20));
        assert.strictEqual(kept.get("b"), "z".repeat(20));
        kept.set("cart", "x".repeat(80));
        yield* store.set("c", "x".repeat(20));
        yield* store.remove("c");
        assert.isUndefined(yield* store.get("c"));
        yield* store.set("c", "x".repeat(20));
        yield* store.clear;
        assert.deepStrictEqual([yield* store.keys, kept.size], [[], 0]);
      }).pipe(Effect.provide(Wallets.storage));
    }),
  );

  it.effect("is memory on a server, with nothing to say", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* visits, { first: "keys", second: undefined, logged: [] });
    }),
  );
});
