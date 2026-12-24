import { assert, describe, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import * as Sealing from "../../src/coinbase/sealing.ts";
import { Hex } from "../../src/index.ts";

/** The secret of two sides, as each one has it. */
const agreed = Effect.gen(function* () {
  const [page, wallet] = [yield* Sealing.generate, yield* Sealing.generate];
  return [
    yield* Sealing.secret(page, wallet.public),
    yield* Sealing.secret(wallet, page.public),
  ] as const;
});

describe("the messages of the passkey wallet", () => {
  it.effect("both sides have the same secret, and no script can read it out", () =>
    Effect.gen(function* () {
      const [page, wallet] = yield* agreed;
      const message = { method: "personal_sign", params: ["0x00"] };
      assert.deepStrictEqual(
        yield* Sealing.open(wallet, yield* Sealing.seal(page, message)),
        message,
      );
      for (const secret of [page, wallet]) {
        assert.isFalse(secret.extractable);
        assert.deepStrictEqual({ ...secret.algorithm }, { name: "AES-GCM", length: 256 } as object);
        const read = yield* Effect.exit(
          Effect.tryPromise(() => crypto.subtle.exportKey("raw", secret)),
        );
        assert.strictEqual(read._tag, "Failure");
      }
    }),
  );

  it.effect("each message has an `iv` of its own: two of the same say nothing alike", () =>
    Effect.gen(function* () {
      const [secret] = yield* agreed;
      const sealed = yield* Effect.all(
        Array.from({ length: 50 }, () => Sealing.seal(secret, "the same")),
      );
      for (const { iv } of sealed) assert.strictEqual(iv.length, 12);
      const ivs = new Set(sealed.map(({ iv }) => Hex.fromBytes(iv)));
      const texts = sealed.map(({ cipherText }) => Hex.fromBytes(new Uint8Array(cipherText)));
      assert.strictEqual(ivs.size, 50);
      assert.strictEqual(new Set(texts).size, 50);
    }),
  );

  it.effect("keys that are none do not fit, and the failure does not have them", () =>
    Effect.gen(function* () {
      const keys = yield* Sealing.generate;
      const broken = { ...keys, private: Redacted.make("00ff") };
      const error = yield* Effect.flip(Sealing.secret(broken, keys.public));
      assert.include(error.message, "do not fit together");
      assert.notInclude(JSON.stringify(error), "00ff");
    }),
  );
});
