import { assert, describe, it } from "@effect/vitest";
import { HDKey } from "@scure/bip32";
import { Effect, Redacted } from "effect";
import { Hex } from "../../src/index.ts";
import { Mnemonic } from "../../src/mnemonic.ts";
import { vectors as derivations } from "../fixtures/mnemonic/bip32.ts";
import { inJapanese, type Vector, vectors } from "../fixtures/mnemonic/bip39.ts";
import { drawing } from "../harness/random.ts";
import { bytesOf, given, wordsOf } from "./kit.ts";
import { lists } from "./lists.ts";

/** The private key an extended private key holds, as this library writes one. */
const keyOf = (xprv: string) => Hex.fromBytes(HDKey.fromExtendedKey(xprv).privateKey!);

/** A vector, from its random bytes to its root key, and from the phrase it is written as. */
const holds = Effect.fnUntraced(function* (vector: Vector, wordlist: Mnemonic.Wordlist) {
  const entropy = bytesOf(vector.entropy);
  const drawn = yield* Mnemonic.generate(wordlist, { words: wordsOf(entropy) }).pipe(
    drawing(entropy),
  );
  // the Japanese file writes an accent in one character with its letter, the lists in one of its own
  const phrase = vector.phrase.normalize("NFD");
  assert.strictEqual(Redacted.value(drawn), phrase);
  const read = yield* given(vector.phrase, wordlist);
  assert.strictEqual(Redacted.value(read), phrase);
  const seed = yield* Mnemonic.toSeed(read, { passphrase: Redacted.make(vector.passphrase) });
  assert.strictEqual(Hex.fromBytes(Redacted.value(seed)), vector.seed);
  const root = yield* Mnemonic.privateKey(seed, "m");
  assert.strictEqual(Redacted.value(root), keyOf(vector.xprv));
});

describe("the test vectors of BIP-39", () => {
  it.effect.each(lists)("$wordlist.name", ({ wordlist, file }) =>
    Effect.gen(function* () {
      assert.strictEqual(vectors[file]!.length, 24);
      yield* Effect.forEach(vectors[file]!, (vector) => holds(vector, wordlist));
    }),
  );

  it.effect("Japanese, with a passphrase in Japanese", () =>
    Effect.gen(function* () {
      const { wordlist } = lists.find(({ file }) => file === "japanese")!;
      assert.strictEqual(inJapanese.length, 24);
      yield* Effect.forEach(inJapanese, (vector) => holds(vector, wordlist));
    }),
  );
});

describe("the test vectors of BIP-32", () => {
  it.effect.each(derivations)("the keys of the seed $seed", ({ seed, keys }) =>
    Effect.gen(function* () {
      for (const [path, xprv] of keys) {
        const key = yield* Mnemonic.privateKey(Redacted.make(bytesOf(seed)), path);
        assert.strictEqual(Redacted.value(key), keyOf(xprv), path);
      }
    }),
  );
});
