import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import * as WebCrypto from "effect/crypto/WebCrypto";
import { TestClock } from "effect/testing";
import { Siwe } from "../../src/siwe.ts";
import { keptIn } from "../../src/siwe/nonces.ts";

const take = (nonce: string) => Siwe.Nonces.use((nonces) => nonces.take(nonce));

describe("Siwe.noncesInMemory", () => {
  it.effect("gives a nonce of 32 characters that EIP-4361 allows, a new one each time", () =>
    Effect.gen(function* () {
      const nonces = yield* Effect.all(Array.from({ length: 100 }, () => Siwe.nonce));
      assert.strictEqual(new Set(nonces).size, 100);
      for (const nonce of nonces) assert.match(nonce, /^[0-9a-f]{32}$/);
    }).pipe(Effect.provide(Siwe.noncesInMemory())),
  );

  it.effect(
    "a nonce is the bytes of the WebCrypto reference: a test that gives them knows it",
    () =>
      Effect.gen(function* () {
        const asked: Array<number> = [];
        const known = new Proxy(globalThis.crypto, {
          get: (crypto, name) =>
            name === "getRandomValues"
              ? (into: Uint8Array) => {
                  asked.push(into.length);
                  return into.fill(0xab);
                }
              : Reflect.get(crypto, name, crypto),
        });
        const nonce = yield* Siwe.nonce.pipe(Effect.provideService(WebCrypto.WebCrypto, known));
        assert.strictEqual(nonce, "ab".repeat(16));
        assert.deepStrictEqual(asked, [16]);
        // and it is the one that was kept
        assert.isTrue(yield* take(nonce));
      }).pipe(Effect.provide(Siwe.noncesInMemory())),
  );

  it.effect("takes a nonce once", () =>
    Effect.gen(function* () {
      const [first, second] = [yield* Siwe.nonce, yield* Siwe.nonce];
      assert.isTrue(yield* take(first));
      assert.isFalse(yield* take(first));
      assert.isTrue(yield* take(second));
      assert.isFalse(yield* take("never0given"));
    }).pipe(Effect.provide(Siwe.noncesInMemory())),
  );

  it.effect("takes it once when a hundred ask at the same time", () =>
    Effect.gen(function* () {
      const nonce = yield* Siwe.nonce;
      const taken = yield* Effect.all(
        Array.from({ length: 100 }, () => take(nonce)),
        { concurrency: "unbounded" },
      );
      assert.strictEqual(taken.filter(Boolean).length, 1);
      assert.isFalse(yield* take(nonce));
    }).pipe(Effect.provide(Siwe.noncesInMemory())),
  );

  it.effect("keeps it ten minutes, to the millisecond", () =>
    Effect.gen(function* () {
      const [early, late] = [yield* Siwe.nonce, yield* Siwe.nonce];
      yield* TestClock.adjust("599999 millis");
      assert.isTrue(yield* take(early));
      yield* TestClock.adjust("1 millis");
      assert.isFalse(yield* take(late));
    }).pipe(Effect.provide(Siwe.noncesInMemory())),
  );

  it.effect("keeps it for as long as it is told", () =>
    Effect.gen(function* () {
      const nonce = yield* Siwe.nonce;
      yield* TestClock.adjust("1 minute");
      assert.isFalse(yield* take(nonce));
    }).pipe(Effect.provide(Siwe.noncesInMemory({ lifetime: "1 minute" }))),
  );

  it.effect("forgets the nonces nobody used, as others are given", () => {
    const kept = new Map<string, number>();
    return Effect.gen(function* () {
      for (let given = 0; given < 20; given++) yield* Siwe.nonce;
      assert.strictEqual(kept.size, 20);
      yield* TestClock.adjust("30 seconds");
      const later = yield* Siwe.nonce;
      yield* TestClock.adjust("30 seconds");
      const last = yield* Siwe.nonce;
      assert.deepStrictEqual([...kept.keys()], [later, last]);
    }).pipe(Effect.provideService(Siwe.Nonces, keptIn(kept, 60_000)));
  });
});
