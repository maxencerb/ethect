import { inspect } from "node:util";
import { assert, describe, it } from "@effect/vitest";
import { HDKey } from "@scure/bip32";
import { Effect, Redacted } from "effect";
import * as WebCrypto from "effect/crypto/WebCrypto";
import { Hex, Signer } from "../../src/index.ts";
import { Mnemonic } from "../../src/mnemonic.ts";
import { english } from "../../src/mnemonic/wordlists/english.ts";
import { assertSealed, marker, observed } from "../harness/leaks.ts";
import { residue, residueOfInterrupts } from "../harness/residue.ts";
import { given } from "./kit.ts";

const junk = "test test test test test test test test test test test junk";

/**
 * The phrase of the tests that look in memory. No other test has it: the files of a worker share
 * their memory, and what one of them left there of anvil's phrase would look like a leak.
 */
const own = "myself sentence double cake flower defense cool indoor vanish invite copper asset";

/** Everything a value shows of itself. */
const shown = (value: unknown) =>
  [
    String(value),
    JSON.stringify(value),
    inspect(value, { depth: Infinity, showHidden: true }),
  ].join("\n");

describe("a seed phrase stays secret", () => {
  it.effect("in every failure, in the logs and in the spans", () =>
    Effect.gen(function* () {
      const phrase = yield* given(junk, english);
      const passphrase = Redacted.make(marker);
      const seed = Redacted.make(new TextEncoder().encode(marker));
      const words = junk.split(" ");
      const failures: Record<string, Effect.Effect<unknown, Mnemonic.Error | Signer.Error>> = {
        // the marker alone, as a word among eleven of the list, and beside a wrong checksum
        WordCount: given(marker, english),
        UnknownWord: given([...words.slice(1), marker].join(" "), english),
        InvalidSeed: Mnemonic.privateKey(seed, Mnemonic.path(0)),
        InvalidPath: Signer.accounts.pipe(
          Effect.provide(Mnemonic.signer(phrase, { passphrase, paths: ["m/x"] })),
        ),
      };
      for (const [reason, failure] of Object.entries(failures)) {
        const seen = yield* observed(Effect.withSpan(failure, "read"));
        assert.strictEqual(seen.error.reason._tag, reason);
        assertSealed(seen);
        // nor the bytes of the marker, as an array shows them
        assert.notInclude(seen.written + seen.logs + seen.spans, "115, 51, 99");
        assert.include(seen.spans, "read");
      }
      // every word is of the list: none of them is named
      const checksum = yield* observed(given(words.toReversed().join(" "), english));
      assert.strictEqual(checksum.error.reason._tag, "Checksum");
      assert.notMatch(checksum.written + checksum.logs + checksum.spans, /junk/);
    }),
  );

  it.effect("in the phrase, the seed, the key and the signer when they are printed", () =>
    Effect.gen(function* () {
      const phrase = yield* given(junk, english);
      const passphrase = Redacted.make(marker);
      const seed = yield* Mnemonic.toSeed(phrase, { passphrase });
      const key = yield* Mnemonic.privateKey(seed, Mnemonic.path(0));
      const layer = Mnemonic.signer(phrase, { passphrase });
      const signer = yield* Signer.Signer.pipe(Effect.provide(layer));
      const sender = yield* Signer.Sender.pipe(Effect.provide(layer));
      const secrets = [
        "junk",
        marker,
        Hex.fromBytes(Redacted.value(seed)).slice(2),
        // the first bytes of the seed, as an array shows them
        Array.from(Redacted.value(seed).subarray(0, 8)).join(", "),
        Redacted.value(key).slice(2),
      ];
      const fresh = [yield* Mnemonic.generate(english), yield* Signer.generatePrivateKey];
      for (const value of [phrase, seed, key, layer, signer, sender, ...fresh, { phrase, seed }]) {
        for (const secret of secrets) assert.notInclude(shown(value), secret);
      }
      assert.deepStrictEqual([phrase, seed, key, ...fresh].map(String), [
        "<redacted:mnemonic>",
        "<redacted:seed>",
        "<redacted>",
        "<redacted:mnemonic>",
        "<redacted>",
      ]);
    }),
  );

  it.effect("in memory too: no key on the way to an account is left there", () =>
    Effect.gen(function* () {
      const phrase = yield* given(own, english);
      const paths = ["m", "m/44'/60'/1'/0/0", "m/0'/7"];
      const root = HDKey.fromMasterSeed(Redacted.value(yield* Mnemonic.toSeed(phrase)));
      const { looked, left } = yield* residue(
        Signer.accounts.pipe(Effect.provide(Mnemonic.signer(phrase, { paths }))),
      );
      assert.isAbove(looked, 5);
      const secrets: Record<string, Uint8Array> = {
        seed: Redacted.value(yield* Mnemonic.toSeed(phrase)),
      };
      for (const path of paths) {
        const parts = path.split("/");
        for (const depth of parts.keys()) {
          const at = parts.slice(0, depth + 1).join("/");
          const { privateKey, chainCode } = root.derive(at);
          secrets[`the key of ${at}`] = privateKey!;
          secrets[`the chain code of ${at}`] = chainCode!;
        }
      }
      for (const [name, secret] of Object.entries(secrets))
        assert.strictEqual(left(secret), 0, name);
    }),
  );

  it.live("nor the seed of a signer that is interrupted, at any of its steps", () =>
    Effect.gen(function* () {
      const phrase = yield* given(own, english);
      const seed = Redacted.value(yield* Mnemonic.toSeed(phrase));
      const building = Signer.accounts.pipe(Effect.provide(Mnemonic.signer(phrase)));
      const { steps, leaking } = yield* residueOfInterrupts(building, [seed]);
      assert.isAbove(steps, 40);
      assert.deepStrictEqual(leaking, []);
    }),
  );

  it.effect("nor the random bytes of a phrase, which are the phrase", () =>
    Effect.gen(function* () {
      const made = Buffer.from("fedcba9876543210fedcba9876543210", "hex");
      const crypto = {
        subtle: globalThis.crypto.subtle,
        getRandomValues: (into: Uint8Array) => (into.set(made), into),
      } as unknown as Crypto;
      const { value: phrase, left } = yield* residue(
        Effect.provideService(Mnemonic.generate(english), WebCrypto.WebCrypto, crypto),
      );
      assert.strictEqual(left(made), 0);
      const checked = yield* residue(Mnemonic.make(phrase, english));
      assert.strictEqual(checked.left(made), 0);
    }),
  );
});
