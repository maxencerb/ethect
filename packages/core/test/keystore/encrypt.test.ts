import { createDecipheriv, scryptSync } from "node:crypto";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import * as WebCrypto from "effect/crypto/WebCrypto";
import { Hash, Keystore } from "../../src/index.ts";
import { ADDRESS, KEY, opened, PASSWORD } from "./kit.ts";

const encrypted = (key: string, password = PASSWORD) =>
  Keystore.encrypt(Redacted.make(key), Redacted.make(password));

const bytes = (hex: string) => Buffer.from(hex, "hex");

// The scrypt of a new file is a second of work, twice in most of these tests.
describe("Keystore.encrypt", { timeout: 60_000 }, () => {
  it.effect("writes what the scrypt and the AES of Node.js read, and nothing else", () =>
    Effect.gen(function* () {
      const file = JSON.parse(yield* encrypted(KEY.slice(2).toUpperCase()));
      const { cipherparams, ciphertext, kdfparams, mac } = file.crypto;
      const derived = scryptSync(PASSWORD, bytes(kdfparams.salt), 32, {
        N: 2 ** 18,
        r: 8,
        p: 1,
        maxmem: 2 ** 29,
      });
      const cipher = createDecipheriv(
        "aes-128-ctr",
        derived.subarray(0, 16),
        bytes(cipherparams.iv),
      );
      assert.strictEqual(`0x${cipher.update(bytes(ciphertext)).toString("hex")}`, KEY);
      assert.deepStrictEqual(file, {
        address: ADDRESS.slice(2),
        crypto: {
          cipher: "aes-128-ctr",
          cipherparams: { iv: cipherparams.iv },
          ciphertext,
          kdf: "scrypt",
          kdfparams: { dklen: 32, n: 262144, p: 1, r: 8, salt: kdfparams.salt },
          mac: Hash.keccak256(Buffer.concat([derived.subarray(16), bytes(ciphertext)])).slice(2),
        },
        id: file.id,
        version: 3,
      });
      assert.match(mac, /^[\da-f]{64}$/);
      assert.match(file.id, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
    }),
  );

  it.effect("a file is opened again, and two of one key and password share nothing", () =>
    Effect.gen(function* () {
      const files = [yield* encrypted(KEY), yield* encrypted(KEY)] as const;
      assert.strictEqual(yield* opened(files[0]), KEY);
      const [first, second] = files.map((file) => JSON.parse(file));
      assert.notStrictEqual(first.id, second.id);
      assert.notStrictEqual(first.crypto.kdfparams.salt, second.crypto.kdfparams.salt);
      assert.notStrictEqual(first.crypto.cipherparams.iv, second.crypto.cipherparams.iv);
      assert.notStrictEqual(first.crypto.ciphertext, second.crypto.ciphertext);
    }),
  );

  it.effect("the random bytes are those of the WebCrypto reference", () =>
    Effect.gen(function* () {
      const asked: Array<number> = [];
      const counted = new Proxy(globalThis.crypto, {
        get: (crypto, name) =>
          name === "getRandomValues"
            ? (into: Uint8Array<ArrayBuffer>) => {
                asked.push(into.length);
                return into.fill(asked.length);
              }
            : Reflect.get(crypto, name, crypto),
      });
      const file = yield* encrypted(KEY).pipe(
        Effect.provideService(WebCrypto.WebCrypto, counted),
        Effect.map((text) => JSON.parse(text)),
      );
      assert.deepStrictEqual(asked, [32, 16, 16]);
      assert.strictEqual(file.crypto.kdfparams.salt, "01".repeat(32));
      assert.strictEqual(file.crypto.cipherparams.iv, "02".repeat(16));
      assert.strictEqual(file.id, "03030303-0303-4303-8303-030303030303");
    }),
  );

  it.effect("what is no key is refused, and a password that is no string is a defect", () =>
    Effect.gen(function* () {
      const wiped = Redacted.make(KEY);
      Redacted.wipeUnsafe(wiped);
      const keys = [
        Redacted.make(""),
        Redacted.make("0x12"),
        Redacted.make(`0x${"0".repeat(64)}`),
        Redacted.make(undefined as unknown as string),
        wiped,
      ];
      for (const key of keys) {
        const error = yield* Effect.flip(Keystore.encrypt(key, Redacted.make(PASSWORD)));
        assert.strictEqual(error.reason, "InvalidKey");
      }
      const unset = Redacted.make(undefined as unknown as string);
      const defect = yield* Keystore.encrypt(Redacted.make(KEY), unset).pipe(
        Effect.catchDefect((defect) => Effect.succeed(String(defect))),
      );
      assert.include(defect, "got undefined");
    }),
  );
});
