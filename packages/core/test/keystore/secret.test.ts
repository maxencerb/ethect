import { pbkdf2Sync, scryptSync } from "node:crypto";
import { inspect } from "node:util";
import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Redacted } from "effect";
import * as WebCrypto from "effect/crypto/WebCrypto";
import { Keystore } from "../../src/index.ts";
import { assertSealed, marker, observed } from "../harness/leaks.ts";
import { residue } from "../harness/residue.ts";
import { KEY, opened, PASSWORD, refused, watched, written } from "./kit.ts";

/** A file that opens with the password, with the marker in one of its fields. */
const marked = (change: (file: ReturnType<typeof written>) => object) =>
  JSON.stringify(change(written()));

describe("a keystore stays secret", () => {
  it.effect("the password, the key and the file, in every failure, in the logs and the spans", () =>
    Effect.gen(function* () {
      const password = Redacted.make(PASSWORD);
      const open = (file: string) => Keystore.decrypt(file, password);
      const opening = (change: (crypto: ReturnType<typeof written>["crypto"]) => object) =>
        open(marked((file) => ({ ...file, crypto: { ...file.crypto, ...change(file.crypto) } })));
      const address = "70997970c51812dc3a010c7d01b50e0d17dc79c8";
      const failures: ReadonlyArray<
        readonly [Keystore.Error["reason"]["_tag"], Effect.Effect<unknown, Keystore.Error>]
      > = [
        // a secret given where the file goes: what the parser says of it quotes it
        ["InvalidFile", open(marker)],
        ["InvalidFile", open(marked((file) => ({ ...file, address: marker })))],
        ["Unsupported", open(marked((file) => ({ ...file, version: marker })))],
        ["Unsupported", opening(() => ({ cipher: marker }))],
        ["Unsupported", opening(() => ({ kdf: marker }))],
        ["InvalidFile", opening(() => ({ ciphertext: marker }))],
        ["InvalidFile", opening(() => ({ mac: marker }))],
        ["InvalidFile", opening(() => ({ cipherparams: { iv: marker } }))],
        [
          "InvalidFile",
          opening(({ kdfparams }) => ({ kdfparams: { ...kdfparams, salt: marker } })),
        ],
        ["InvalidFile", opening(({ kdfparams }) => ({ kdfparams: { ...kdfparams, n: marker } }))],
        ["TooCostly", opening(({ kdfparams }) => ({ kdfparams: { ...kdfparams, n: 2 ** 40 } }))],
        ["AddressMismatch", open(marked((file) => ({ ...file, address })))],
        ["WrongPassword", Keystore.decrypt(JSON.stringify(written()), Redacted.make(marker))],
        ["InvalidKey", Keystore.encrypt(Redacted.make(marker), Redacted.make(marker))],
      ];
      for (const [reason, failure] of failures) {
        const seen = yield* observed(Effect.withSpan(failure, "open"));
        assert.strictEqual(seen.error.reason._tag, reason);
        assertSealed(seen);
        const all = seen.written + seen.logs + seen.spans;
        // nor what else those hold
        for (const secret of [PASSWORD, KEY.slice(2), address]) assert.notInclude(all, secret);
        assert.include(seen.spans, "open");
      }
    }),
  );

  it.effect("the key that comes out, when it is printed", () =>
    Effect.gen(function* () {
      const key = yield* Keystore.decrypt(JSON.stringify(written()), Redacted.make(PASSWORD));
      const shown = [
        ...[key].map(String),
        JSON.stringify(key),
        inspect(key, { showHidden: true, depth: null }),
      ];
      assert.notInclude(shown.join("\n"), KEY.slice(2));
      assert.strictEqual(Redacted.value(key), KEY);
    }),
  );

  it.effect("the bytes of the password, of what it gives and of the key are wiped after", () =>
    Effect.gen(function* () {
      const file = written({ kdf: "pbkdf2" });
      const { ciphertext } = file.crypto;
      const password = Buffer.from(PASSWORD).toString("hex");
      const key = KEY.slice(2);
      const address = "70997970c51812dc3a010c7d01b50e0d17dc79c8";
      const steps = ["PBKDF2 key", "derived", "AES-CTR key", "given to AES", "made by AES"];

      const using = Effect.fnUntraced(function* (run: Effect.Effect<unknown, unknown>) {
        const { seen, crypto } = watched();
        yield* Effect.provideService(run, WebCrypto.WebCrypto, crypto);
        for (const { by, was, now } of seen)
          if (was !== ciphertext) assert.deepStrictEqual(now, new Uint8Array(now.length), by);
        return Object.fromEntries(seen.map(({ by, was }) => [by, was]));
      });

      const open = yield* using(opened(JSON.stringify(file)));
      assert.deepStrictEqual(Object.keys(open), steps);
      assert.strictEqual(open["PBKDF2 key"], password);
      assert.strictEqual(open["made by AES"], key);
      // and when it fails, before the key is decrypted and after
      const wrong = yield* using(refused(JSON.stringify(file), "another"));
      assert.deepStrictEqual(Object.keys(wrong), steps.slice(0, 2));
      const other = yield* using(refused(JSON.stringify({ ...file, address })));
      assert.strictEqual(other["made by AES"], key);
    }),
  );

  it.effect("no copy of the password, of what it gives or of the key is left in memory", () =>
    Effect.gen(function* () {
      const password = Buffer.from(PASSWORD);
      const key = Buffer.from(KEY.slice(2), "hex");
      const address = "70997970c51812dc3a010c7d01b50e0d17dc79c8";
      for (const kdf of ["scrypt", "pbkdf2"] as const) {
        const file = written({ kdf });
        const salt = Buffer.from(file.crypto.kdfparams.salt, "hex");
        const derived =
          kdf === "scrypt"
            ? scryptSync(PASSWORD, salt, 32, { N: 2, r: 8, p: 1 })
            : pbkdf2Sync(PASSWORD, salt, 2, 32, "sha256");
        // the half that decrypts, and the one that checks the password
        const secrets = [password, key, derived.subarray(0, 16), derived.subarray(16)];
        for (const text of [JSON.stringify(file), JSON.stringify({ ...file, address })]) {
          const { looked, left } = yield* residue(Effect.exit(opened(text)));
          assert.isAbove(looked, 5);
          assert.deepStrictEqual(secrets.map(left), [0, 0, 0, 0], kdf);
        }
      }
    }),
  );

  it.live("nor of one that is interrupted, before, while or after a step gives its bytes", () =>
    Effect.gen(function* () {
      const file = JSON.stringify(written({ kdf: "pbkdf2" }));
      // how many turns of the microtask queue there are between the answer and the interrupt
      const moments = Array.from({ length: 12 }, (_, turns) => turns - 1);
      for (const [step, turns] of moments.flatMap((turns) => [
        ["deriveBits", turns] as const,
        ["encrypt", turns] as const,
      ])) {
        const { seen, crypto } = watched();
        const asked = yield* Deferred.make<void>();
        let answer = () => {};
        // the answer comes when nobody waits for it any more
        const real = crypto.subtle[step] as (...args: ReadonlyArray<unknown>) => Promise<unknown>;
        const late = async (...args: ReadonlyArray<unknown>) => {
          const bytes = await real(...args);
          const waited = new Promise<void>((resolve) => {
            answer = resolve;
          });
          Deferred.doneUnsafe(asked, Effect.void);
          await waited;
          return bytes;
        };
        Object.assign(crypto.subtle, { [step]: late });
        const fiber = yield* opened(file).pipe(
          Effect.provideService(WebCrypto.WebCrypto, crypto),
          Effect.forkChild,
        );
        yield* Deferred.await(asked);
        yield* Effect.promise(async () => {
          if (turns >= 0) answer();
          for (let turn = 0; turn < turns; turn++) await Promise.resolve();
          fiber.interruptUnsafe();
          answer();
          await new Promise((next) => setImmediate(next));
        });
        yield* Fiber.await(fiber);
        const secret = seen.filter(({ by }) => by !== "given to AES");
        assert.isAbove(secret.length, 1);
        for (const { by, now } of secret)
          assert.deepStrictEqual(now, new Uint8Array(now.length), `${step}, ${turns}: ${by}`);
      }
    }),
  );

  it.effect(
    "so are those of a key that is encrypted",
    () =>
      Effect.gen(function* () {
        const { seen, crypto } = watched();
        yield* Keystore.encrypt(Redacted.make(KEY), Redacted.make(PASSWORD)).pipe(
          Effect.provideService(WebCrypto.WebCrypto, crypto),
        );
        const [derived, key, encrypted] = seen;
        assert.strictEqual(key?.was, KEY.slice(2));
        for (const now of [key?.now, derived?.now]) assert.deepStrictEqual(now, new Uint8Array(32));
        // what is written in the file is no secret
        assert.notDeepEqual(encrypted?.now, new Uint8Array(32));
      }),
    60_000,
  );
});
