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

  it.effect("is memory on a server, with nothing to say", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* visits, { first: "keys", second: undefined, logged: [] });
    }),
  );
});
