import { assert, describe, it, vi } from "@effect/vitest";
import { Effect, Fiber, Redacted } from "effect";
import * as WebCrypto from "effect/crypto/WebCrypto";
import { privateKeyToAddress } from "viem/accounts";
import { Keystore, Signer, Signing } from "../../src/index.ts";
import { ADDRESS, KEY, opened, PASSWORD, refused, written } from "./kit.ts";

/** The two files of the specification of the format, with the key and the password it gives. */
const SPECIFICATION = {
  password: "testpassword",
  key: "0x7a28b5ba57c53603b0b07b56bba752f7784bf506fa95edc395f5cf6c7514fe9d",
  pbkdf2: `{
    "crypto" : {
        "cipher" : "aes-128-ctr",
        "cipherparams" : { "iv" : "6087dab2f9fdbbfaddc31a909735c1e6" },
        "ciphertext" : "5318b4d5bcd28de64ee5559e671353e16f075ecae9f99c7a79a38af5f869aa46",
        "kdf" : "pbkdf2",
        "kdfparams" : {
            "c" : 262144,
            "dklen" : 32,
            "prf" : "hmac-sha256",
            "salt" : "ae3cd4e7013836a3df6bd7241b12db061dbe2c6785853cce422d148a624ce0bd"
        },
        "mac" : "517ead924a9d0dc3124507e3393d175ce3ff7c1e96529c6c555ce9e51205e9b2"
    },
    "id" : "3198bc9c-6672-5ab3-d995-4942343ae5b6",
    "version" : 3
  }`,
  scrypt: `{
    "crypto" : {
        "cipher" : "aes-128-ctr",
        "cipherparams" : { "iv" : "83dbcc02d8ccb40e466191a123791e0e" },
        "ciphertext" : "d172bf743a674da9cdad04534d56926ef8358534d458fffccd4e6ad2fbde479c",
        "kdf" : "scrypt",
        "kdfparams" : {
            "dklen" : 32,
            "n" : 262144,
            "p" : 8,
            "r" : 1,
            "salt" : "ab0c7876052600dd703518d6fc3fe8984592145b591fc8fb5c6d43190334ba19"
        },
        "mac" : "2103ac29920d71da29f15d75b4a16dbe95cfd7ff8faea1056c33131d846e3097"
    },
    "id" : "3198bc9c-6672-5ab3-d995-4942343ae5b6",
    "version" : 3
  }`,
};

/** A file with its `crypto` changed. */
const changed = (crypto: object) => {
  const file = written();
  return JSON.stringify({ ...file, crypto: { ...file.crypto, ...crypto } });
};

/** A file with the parameters of its scrypt changed. */
const asking = (kdfparams: object) =>
  changed({ kdfparams: { ...written().crypto.kdfparams, ...kdfparams } });

describe("Keystore.decrypt", () => {
  for (const kdf of ["pbkdf2", "scrypt"] as const)
    it.effect(
      `the ${kdf} file of the specification`,
      () =>
        Effect.gen(function* () {
          const { password, key } = SPECIFICATION;
          assert.strictEqual(yield* opened(SPECIFICATION[kdf], password), key);
        }),
      60_000,
    );

  it.effect("the files others write: geth, Foundry, ethers 5 and 6", () =>
    Effect.gen(function* () {
      const { crypto, id, version } = written();
      const files = {
        // the address first, and in lowercase
        geth: { address: ADDRESS.slice(2), crypto, id, version },
        // no address
        foundry: { crypto, id, version },
        // capitals, and what ethers adds for itself
        ethers5: { address: ADDRESS.slice(2), id, version, Crypto: crypto, "x-ethers": { a: 1 } },
        ethers6: { address: ADDRESS.slice(2).toUpperCase(), id, version, Crypto: crypto },
        // the prefix, a name of a field in capitals, no address and a version as text
        others: { address: "", CRYPTO: { ...crypto, mac: `0x${crypto.mac}` }, version: "3" },
        prefixed: { address: ADDRESS, crypto, version },
      };
      for (const [name, file] of Object.entries(files))
        assert.strictEqual(yield* opened(JSON.stringify(file)), KEY, name);
    }),
  );

  it.effect("any key and any password, for scrypt and for PBKDF2, as Node.js encrypts them", () =>
    Effect.gen(function* () {
      const passwords = [
        "",
        " ",
        "p\u00e4ss",
        "pa\u0308ss",
        "\u{1f511}",
        "a".repeat(200),
        "\u0000",
      ];
      for (const [index, password] of passwords.entries())
        for (const kdf of ["scrypt", "pbkdf2"] as const) {
          // a key that starts with zeros keeps them
          const key = `0x${"0".repeat(index * 9)}${"7".repeat(64 - index * 9)}` as const;
          const address = privateKeyToAddress(key);
          const file = JSON.stringify({ ...written({ key, password, kdf }), address });
          assert.strictEqual(yield* opened(file, password), key);
        }
    }),
  );

  it.effect("the counter of the cipher is its 16 bytes, and goes round after the last", () =>
    Effect.gen(function* () {
      const file = written({ iv: new Uint8Array(16).fill(0xff) });
      assert.strictEqual(yield* opened(JSON.stringify(file)), KEY);
      const half = written({ iv: Uint8Array.from({ length: 16 }, (_, at) => (at < 8 ? 0 : 0xff)) });
      assert.strictEqual(yield* opened(JSON.stringify(half)), KEY);
    }),
  );

  it.effect("the key signs, as Signing.privateKey takes it", () =>
    Effect.gen(function* () {
      const key = yield* Keystore.decrypt(JSON.stringify(written()), Redacted.make(PASSWORD));
      const address = yield* Signer.address.pipe(Effect.provide(Signing.privateKey(key)));
      assert.strictEqual(address.toLowerCase(), ADDRESS);
    }),
  );

  it.effect("another password is refused, before anything is decrypted", () =>
    Effect.gen(function* () {
      const file = JSON.stringify(written());
      let asked = 0;
      const watched = new Proxy(globalThis.crypto, {
        get: (crypto, name) => {
          if (name === "subtle") asked += 1;
          return Reflect.get(crypto, name, crypto);
        },
      });
      for (const password of ["", "Correct horse battery staple", `${PASSWORD} `]) {
        const error = yield* refused(file, password).pipe(
          Effect.provideService(WebCrypto.WebCrypto, watched),
        );
        assert.strictEqual(error._tag, "KeystoreError");
        assert.strictEqual(error.reason, "WrongPassword");
      }
      assert.strictEqual(asked, 0);
      yield* opened(file).pipe(Effect.provideService(WebCrypto.WebCrypto, watched));
      assert.isAbove(asked, 0);
    }),
  );

  it.effect("a file that was changed is refused as a wrong password is", () =>
    Effect.gen(function* () {
      const { crypto } = written();
      const ciphertext = `${crypto.ciphertext.startsWith("0") ? "1" : "0"}${crypto.ciphertext.slice(1)}`;
      const error = yield* refused(changed({ ...crypto, ciphertext }));
      assert.strictEqual(error.reason, "WrongPassword");
      assert.include(error.message, "changed");
    }),
  );

  it.effect("the address of another key is refused", () =>
    Effect.gen(function* () {
      const address = "70997970c51812dc3a010c7d01b50e0d17dc79c8";
      const error = yield* refused(JSON.stringify({ address, ...written() }));
      assert.strictEqual(error.reason, "AddressMismatch");
    }),
  );

  it.effect("what is encrypted and is no key is refused", () =>
    Effect.gen(function* () {
      const order = "0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141";
      for (const key of [`0x${"0".repeat(64)}`, order])
        assert.strictEqual((yield* refused(JSON.stringify(written({ key })))).reason, "InvalidKey");
    }),
  );

  it.effect("what is no keystore is refused, with the field that is wrong", () =>
    Effect.gen(function* () {
      const { crypto } = written();
      const files: ReadonlyArray<readonly [file: string, says: string]> = [
        ["", "expected JSON"],
        ["not json", "expected JSON"],
        [KEY, "expected JSON"],
        ["null", "expected JSON"],
        ["[]", "expected JSON"],
        ["3", "expected JSON"],
        [JSON.stringify({ version: 3 }), "expected JSON"],
        [JSON.stringify({ version: 3, crypto: "aes" }), "expected JSON"],
        [JSON.stringify({ crypto }), "`version`"],
        [JSON.stringify({ ...written(), address: "0x12" }), "`address`"],
        [JSON.stringify({ ...written(), address: 7 }), "`address`"],
        [changed({ cipher: undefined }), "`cipher`"],
        [changed({ cipherparams: undefined }), "`iv`"],
        [changed({ cipherparams: { iv: "00" } }), "`iv`"],
        [changed({ ciphertext: "00".repeat(31) }), "`ciphertext`"],
        [changed({ ciphertext: "00".repeat(33) }), "`ciphertext`"],
        [changed({ ciphertext: "zz".repeat(32) }), "`ciphertext`"],
        [changed({ ciphertext: `${"00".repeat(32)}\n` }), "`ciphertext`"],
        [changed({ mac: undefined }), "`mac`"],
        [changed({ mac: "00" }), "`mac`"],
        [changed({ kdf: undefined }), "`kdf`"],
        [changed({ kdfparams: undefined }), "`dklen`"],
        // fewer bytes than the cipher and the mac take
        [asking({ dklen: 31 }), "`dklen`"],
        [asking({ salt: "0" }), "`salt`"],
        [asking({ salt: undefined }), "`salt`"],
        [asking({ n: 1 }), "`n`"],
        [asking({ n: 3 }), "`n`"],
        [asking({ n: "2" }), "`n`"],
        [asking({ n: 2.5 }), "`n`"],
        [asking({ r: 0 }), "`r`"],
        [asking({ p: -1 }), "`p`"],
        [changed({ kdf: "pbkdf2", kdfparams: { dklen: 32, salt: "", c: 0 } }), "`c`"],
      ];
      for (const [file, says] of files) {
        const error = yield* refused(file);
        assert.strictEqual(error.reason, "InvalidFile", file);
        assert.include(error.message, says);
      }
    }),
  );

  it.effect("a value that is no text is refused, whatever its type says", () =>
    Effect.gen(function* () {
      for (const file of [undefined, null, {}, Symbol("file")])
        assert.strictEqual((yield* refused(file as string)).reason, "InvalidFile");
    }),
  );

  it.effect("a version, a cipher or a key derivation that is not known is another failure", () =>
    Effect.gen(function* () {
      const pbkdf2 = { dklen: 32, salt: "", c: 1, prf: "hmac-sha512" };
      const files: ReadonlyArray<readonly [file: string, says: string]> = [
        [JSON.stringify({ ...written(), version: 1 }), "version 3"],
        [JSON.stringify({ ...written(), version: "1" }), "version 3"],
        [JSON.stringify({ ...written(), version: 4 }), "version 3"],
        [changed({ cipher: "aes-128-cbc" }), "`aes-128-ctr`"],
        [changed({ kdf: "argon2id" }), "`scrypt` and `pbkdf2`"],
        [changed({ kdf: "pbkdf2", kdfparams: pbkdf2 }), "`hmac-sha256`"],
      ];
      for (const [file, says] of files) {
        const error = yield* refused(file);
        assert.strictEqual(error.reason, "Unsupported", file);
        assert.include(error.message, says);
      }
    }),
  );

  it.effect("a file that asks for too much work is refused before any is done", () =>
    Effect.gen(function* () {
      const pbkdf2 = { dklen: 32, salt: "", c: 2 ** 22 + 1, prf: "hmac-sha256" };
      const files = [
        asking({ n: 2 ** 30 }),
        asking({ n: 2 ** 1000 }),
        asking({ n: 2 ** 20, r: 8 }),
        asking({ r: 2 ** 40 }),
        asking({ p: 2 ** 40 }),
        asking({ r: 2 ** 52, p: 2 ** 52 }),
        changed({ kdf: "pbkdf2", kdfparams: pbkdf2 }),
      ];
      const start = performance.now();
      for (const file of files) {
        const error = yield* refused(file);
        assert.include(["TooCostly", "InvalidFile"], error.reason);
        if (error.reason === "TooCostly") assert.include(error.message, "4194304");
      }
      assert.isBelow(performance.now() - start, 1000);
    }),
  );

  it.effect("a length nobody needs costs nothing: the first 32 bytes are the ones that count", () =>
    Effect.gen(function* () {
      const file = written();
      const kdfparams = { ...file.crypto.kdfparams, dklen: 2 ** 40 };
      assert.strictEqual(
        yield* opened(JSON.stringify({ ...file, crypto: { ...file.crypto, kdfparams } })),
        KEY,
      );
    }),
  );

  it.live("one that is interrupted stops its work", () =>
    Effect.gen(function* () {
      // the most a file may ask for: seconds of work, in slices of 10 ms
      const slices = vi.spyOn(globalThis, "setTimeout");
      const fiber = yield* Effect.forkChild(refused(asking({ n: 2 ** 19, r: 8, p: 1 })));
      yield* Effect.sleep(100);
      yield* Fiber.interrupt(fiber);
      yield* Effect.sleep(20);
      const done = slices.mock.calls.length;
      assert.isAbove(done, 2);
      yield* Effect.sleep(200);
      // the sleep of this test is one more
      assert.isAtMost(slices.mock.calls.length - done, 3);
      slices.mockRestore();
    }),
  );

  it.effect(
    "a password that is no string is a defect, and so is a page with no crypto.subtle",
    () =>
      Effect.gen(function* () {
        const file = JSON.stringify(written());
        const wiped = Redacted.make(PASSWORD);
        Redacted.wipeUnsafe(wiped);
        const unset = Redacted.make(undefined as unknown as string);
        const said = (effect: Effect.Effect<unknown, unknown>) =>
          effect.pipe(
            Effect.as("nothing"),
            Effect.catchDefect((defect) => Effect.succeed(String(defect))),
            Effect.orDie,
          );
        assert.include(yield* said(Keystore.decrypt(file, unset)), "got undefined");
        assert.include(yield* said(Keystore.decrypt(file, wiped)), "wiped");
        const insecure = { getRandomValues: () => undefined } as unknown as Crypto;
        const page = Effect.provideService(opened(file), WebCrypto.WebCrypto, insecure);
        assert.include(yield* said(page), "crypto.subtle is not available");
      }),
  );
});
