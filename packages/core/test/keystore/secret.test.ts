import { inspect } from "node:util";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { Keystore } from "../../src/index.ts";
import { assertSealed, marker, observed } from "../harness/leaks.ts";
import { KEY, PASSWORD, written } from "./kit.ts";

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
        readonly [Keystore.Error["reason"], Effect.Effect<unknown, Keystore.Error>]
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
        assert.strictEqual(seen.error.reason, reason);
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
});
