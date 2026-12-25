import { createDecipheriv, scryptSync } from "node:crypto";
import { NodeServices } from "@effect/platform-node";
import { assert, layer, vi } from "@effect/vitest";
import { Context, Deferred, Effect, Fiber, FileSystem, Layer, Redacted } from "effect";
import * as WebCrypto from "effect/crypto/WebCrypto";

import { Hash, Keystore } from "../../src/index.ts";
import { ADDRESS, cast, KEY, PASSWORD, watched } from "./kit.ts";

const encrypted = (key: string, password = PASSWORD) =>
  Keystore.encrypt(Redacted.make(key), Redacted.make(password));

const bytes = (hex: string) => Buffer.from(hex, "hex");

/** The `crypto` of the platform, and the random bytes it was asked for. */
const drawing = () => {
  const { seen, crypto } = watched();
  const drawn: Array<string> = [];
  const getRandomValues = (into: Uint8Array<ArrayBuffer>) => {
    globalThis.crypto.getRandomValues(into);
    drawn.push(Buffer.from(into).toString("hex"));
    return into;
  };
  const randomUUID = () => "03030303-0303-4303-8303-030303030303";
  return { seen, drawn, crypto: Object.assign(crypto, { getRandomValues, randomUUID }) as Crypto };
};

/**
 * One file for all the tests, with what went through `crypto` while it was made: each is a second
 * of scrypt.
 */
class Written extends Context.Service<
  Written,
  Omit<ReturnType<typeof drawing>, "crypto"> & { readonly text: string }
>()("test/keystore/Written") {
  static readonly layer = Layer.effect(Written)(
    Effect.gen(function* () {
      const { crypto, ...recorded } = drawing();
      const text = yield* encrypted(KEY.slice(2).toUpperCase()).pipe(
        Effect.provideService(WebCrypto.WebCrypto, crypto),
      );
      return { ...recorded, text };
    }),
  );
}

layer(Layer.merge(Written.layer, NodeServices.layer), { timeout: 60_000 })(
  "Keystore.encrypt",
  (it) => {
    it.effect("writes what the scrypt and the AES of Node.js read, and nothing else", () =>
      Effect.gen(function* () {
        const file = JSON.parse((yield* Written).text);
        const { cipherparams, ciphertext, kdfparams } = file.crypto;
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
      }),
    );

    it.effect("writes what cast opens", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "ethect-keystore-" });
        yield* fs.writeFileString(`${home}/ours`, (yield* Written).text);
        const password = `--unsafe-password=${PASSWORD}`;
        const printed = yield* cast(home, "decrypt-keystore", "ours", "-k", home, password);
        assert.include(printed.toLowerCase(), KEY.slice(2));
      }).pipe(Effect.scoped),
    );

    it.effect("the random bytes are those of the WebCrypto reference", () =>
      Effect.gen(function* () {
        const { drawn, text } = yield* Written;
        const { crypto, id } = JSON.parse(text);
        assert.deepStrictEqual(drawn, [crypto.kdfparams.salt, crypto.cipherparams.iv]);
        assert.deepStrictEqual(
          drawn.map((hex) => hex.length / 2),
          [32, 16],
        );
        assert.strictEqual(id, "03030303-0303-4303-8303-030303030303");
      }),
    );

    it.effect("the bytes of the key, and of what the password gives, are wiped after", () =>
      Effect.gen(function* () {
        const [derived, key, encrypted] = (yield* Written).seen;
        assert.strictEqual(key?.was, KEY.slice(2));
        for (const now of [key?.now, derived?.now]) assert.deepStrictEqual(now, new Uint8Array(32));
        // what is written in the file is no secret
        assert.notDeepEqual(encrypted?.now, new Uint8Array(32));
      }),
    );

    it.effect("draws new ones each time it is run", () =>
      Effect.gen(function* () {
        const { crypto, drawn } = drawing();
        const writing = Effect.provideService(encrypted(KEY), WebCrypto.WebCrypto, crypto);
        for (const _ of ["once", "again"]) {
          // it stops at the first slice of scrypt: all that is random was drawn
          const slice = yield* Deferred.make<void>();
          vi.stubGlobal("scheduler", {
            yield: async () => Deferred.doneUnsafe(slice, Effect.void),
          });
          const fiber = yield* Effect.forkChild(writing);
          yield* Deferred.await(slice);
          yield* Fiber.interrupt(fiber);
        }
        assert.lengthOf(drawn, 4);
        assert.strictEqual(new Set(drawn).size, 4);
      }).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals()))),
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
          assert.strictEqual(error.reason._tag, "InvalidKey");
        }
        const unset = Redacted.make(undefined as unknown as string);
        const defect = yield* Keystore.encrypt(Redacted.make(KEY), unset).pipe(
          Effect.catchDefect((defect) => Effect.succeed(String(defect))),
        );
        assert.include(defect, "got undefined");
      }),
    );
  },
);
