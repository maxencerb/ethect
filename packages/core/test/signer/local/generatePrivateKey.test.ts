import { assert, describe, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { privateKeyToAddress } from "viem/accounts";
import * as Secp256k1 from "../../../src/crypto/Secp256k1.ts";
import { Signer } from "../../../src/index.ts";
import { drawing } from "../../harness/random.ts";

describe("Signer.generatePrivateKey", () => {
  it.effect("is a new key each time, that Signer.privateKey takes", () =>
    Effect.gen(function* () {
      const first = yield* Signer.generatePrivateKey;
      const second = yield* Signer.generatePrivateKey;
      assert.notStrictEqual(Redacted.value(first), Redacted.value(second));
      assert.match(Redacted.value(first), /^0x[0-9a-f]{64}$/);
      const address = yield* Signer.address.pipe(Effect.provide(Signer.privateKey(first)));
      const viem = privateKeyToAddress(Redacted.value(first) as `0x${string}`);
      assert.strictEqual(address, viem.toLowerCase());
    }),
  );

  it.effect("takes 48 random bytes, whatever they are, and never gives zero or the order", () =>
    Effect.gen(function* () {
      const asked: Array<number> = [];
      for (const byte of [0, 1, 0xff]) {
        const key = yield* Signer.generatePrivateKey.pipe(
          drawing(new Uint8Array(48).fill(byte), asked),
        );
        const scalar = BigInt(Redacted.value(key));
        assert.isTrue(scalar > 0n && scalar < Secp256k1.order);
      }
      assert.deepStrictEqual(asked, [48, 48, 48]);
    }),
  );
});
