import { createHash } from "node:crypto";
import { assert, describe, it } from "@effect/vitest";
import * as Scure from "@scure/bip39";
import { Effect, Redacted, Result, Schema } from "effect";
import { Hex, Signer } from "../../src/index.ts";
import { Mnemonic } from "../../src/mnemonic.ts";
import { english } from "../../src/mnemonic/wordlists/english.ts";
import { japanese } from "../../src/mnemonic/wordlists/japanese.ts";
import { spanish } from "../../src/mnemonic/wordlists/spanish.ts";
import { drawing } from "../harness/random.ts";
import { bytesOf, defectOf, given, wordsOf } from "./kit.ts";
import { lists } from "./lists.ts";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const legal = "legal winner thank year wave sausage worth useful legal winner thank yellow";

describe("the word lists", () => {
  it.each(lists)("$wordlist.name is the file of the BIP", ({ wordlist, scure, sha256: file }) => {
    const words = wordlist.words.split(" ");
    assert.strictEqual(sha256(`${words.join("\n")}\n`), file);
    assert.deepStrictEqual(words, [...scure]);
    // what a phrase is compared in: the list needs no normalising
    assert.strictEqual(wordlist.words.normalize("NFKD").toLowerCase(), wordlist.words);
  });
});

/** Any list, and random bytes of any of the five sizes. */
const Case = Schema.Struct({
  list: Schema.Literals([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]),
  entropy: Schema.Union([16, 20, 24, 28, 32].map((size) => Hex.sized(size))),
});

describe("Mnemonic.generate and Mnemonic.make", () => {
  it.effect.prop(
    "write random bytes as the reference implementation does, and read them back",
    [Case, Schema.String],
    ([{ list, entropy }, passphrase]) =>
      Effect.gen(function* () {
        const { wordlist, scure } = lists[list]!;
        const bytes = bytesOf(entropy);
        const asked: Array<number> = [];
        const phrase = yield* Mnemonic.generate(wordlist, { words: wordsOf(bytes) }).pipe(
          drawing(bytes, asked),
        );
        assert.deepStrictEqual(asked, [bytes.length]);
        const text = Redacted.value(phrase);
        assert.strictEqual(text, Scure.entropyToMnemonic(bytes, scure));
        assert.strictEqual(Redacted.value(yield* given(text, wordlist)), text);
        // a passphrase with half a character is refused by the reference implementation
        if (/\p{Surrogate}/u.test(passphrase)) return;
        const seed = yield* Mnemonic.toSeed(phrase, { passphrase: Redacted.make(passphrase) });
        assert.deepStrictEqual(Redacted.value(seed), Scure.mnemonicToSeedSync(text, passphrase));
      }),
  );

  it.effect.prop(
    "take words of the list when the reference implementation does, and only then",
    [
      Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2047 }))).check(
        Schema.isMinLength(12),
        Schema.isMaxLength(12),
      ),
    ],
    ([indexes]) =>
      Effect.gen(function* () {
        const { wordlist, scure } = lists[1]!;
        // one phrase in 16 has the right checksum: the last word is tried with all of its siblings
        const [last, ...others] = indexes.toReversed();
        const start = last! & ~0xf;
        for (let index = start; index < start + 16; index++) {
          const phrase = [...others.toReversed(), index].map((at) => scure[at]!).join(" ");
          const read = yield* Effect.result(given(phrase, wordlist));
          assert.strictEqual(Result.isSuccess(read), Scure.validateMnemonic(phrase, scure));
          if (Result.isFailure(read)) assert.strictEqual(read.failure.reason._tag, "Checksum");
        }
      }),
  );

  it.effect("draw anew each time, 12 words unless more are asked for", () =>
    Effect.gen(function* () {
      const generate = Mnemonic.generate(english);
      const first = Redacted.value(yield* generate);
      assert.strictEqual(first.split(" ").length, 12);
      assert.notStrictEqual(Redacted.value(yield* generate), first);
      for (const words of [12, 15, 18, 21, 24] as const) {
        const phrase = yield* Mnemonic.generate(english, { words });
        assert.strictEqual(Redacted.value(phrase).split(" ").length, words);
        assert.isTrue(Scure.validateMnemonic(Redacted.value(phrase), [...lists[1]!.scure]));
      }
    }),
  );

  it.effect("capitals, extra spaces and line ends are put right", () =>
    Effect.gen(function* () {
      const typed = `  ${legal.replaceAll(" ", " \n\t ").toUpperCase()}\n`;
      assert.strictEqual(Redacted.value(yield* given(typed, english)), legal);
    }),
  );

  it.effect("an accent is one character or two, and a Japanese phrase has either space", () =>
    Effect.gen(function* () {
      const entropy = new Uint8Array(16).fill(0x5a);
      const accents = Redacted.value(yield* Mnemonic.generate(spanish).pipe(drawing(entropy)));
      assert.notStrictEqual(accents.normalize("NFC"), accents);
      assert.strictEqual(Redacted.value(yield* given(accents.normalize("NFC"), spanish)), accents);
      const spaced = Redacted.value(yield* Mnemonic.generate(japanese).pipe(drawing(entropy)));
      assert.strictEqual(spaced.split(japanese.separator).length, 12);
      const typed = spaced.replaceAll(japanese.separator, " ");
      assert.notStrictEqual(typed, spaced);
      const phrase = yield* given(typed, japanese);
      assert.strictEqual(Redacted.value(phrase), spaced);
      // whichever space it is written with, it is one wallet
      assert.deepStrictEqual(
        Redacted.value(yield* Mnemonic.toSeed(phrase)),
        Scure.mnemonicToSeedSync(typed),
      );
    }),
  );

  const words = legal.split(" ");
  it.effect.each([
    ["nothing", "", "WordCount", "Expected 12, 15, 18, 21 or 24 words, got 0"],
    [
      "a word less",
      words.slice(1).join(" "),
      "WordCount",
      "Expected 12, 15, 18, 21 or 24 words, got 11",
    ],
    ["a word more", `${legal} legal`, "WordCount", "Expected 12, 15, 18, 21 or 24 words, got 13"],
    [
      "a word mistyped",
      legal.replace("thank", "thnak"),
      "UnknownWord",
      "Word 3 of 12 is not in the English word list",
    ],
    [
      "the last word mistyped",
      legal.replace("yellow", "yelow"),
      "UnknownWord",
      "Word 12 of 12 is not in the English word list",
    ],
    [
      "two words swapped",
      legal.replace("legal winner", "winner legal"),
      "Checksum",
      "All 12 words are in the English word list, and their checksum is wrong: a word is another one of the list, or two are swapped",
    ],
  ] as const)("%s is no phrase", ([, phrase, reason, message]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(given(phrase, english));
      assert.strictEqual(error._tag, "MnemonicError");
      assert.strictEqual(error.reason._tag, reason);
      assert.strictEqual(error.message, message);
    }),
  );

  it.effect("a phrase of another list is no phrase of this one", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(given(legal, spanish));
      assert.strictEqual(error.message, "Word 1 of 12 is not in the Spanish word list");
    }),
  );

  it.effect("what a caller without types could give is no phrase either", () =>
    Effect.gen(function* () {
      const wiped = Redacted.make(legal);
      Redacted.wipeUnsafe(wiped);
      const values = [wiped, legal, undefined, Redacted.make(undefined), Redacted.make(12)];
      for (const value of values) {
        const error = yield* Effect.flip(Mnemonic.make(value as never, english));
        assert.strictEqual(error.reason._tag, "WordCount");
      }
      // these would be phrases of few random bits, or of a number of words no wallet reads
      for (const words of [0, 3, 6, 9, 13, 27, 48, Number.NaN]) {
        assert.strictEqual(
          yield* defectOf(Mnemonic.generate(english, { words: words as never })),
          `Error: Expected 12, 15, 18, 21 or 24 words, got ${words}`,
        );
      }
    }),
  );

  const file = english.words.replaceAll(" ", "\n");
  it.effect.each([
    ["the file of the BIP, a word per line", file, "1"],
    ["with commas", english.words.replaceAll(" ", ","), "1"],
    ["with a space before", ` ${english.words}`, "2049"],
    ["with a word less", english.words.replace("abandon ", ""), "2047"],
    [
      "with an empty word",
      english.words.replace("abandon ", " "),
      "2048, 1 of them empty or with a line break",
    ],
    [
      "with the line ends of Windows",
      english.words.replaceAll(" ", "\r "),
      "2048, 2047 of them empty or with a line break",
    ],
    ["with nothing", "", "1"],
  ] as const)("a word list %s is a defect, and never a phrase", ([, words, got]) =>
    Effect.gen(function* () {
      const wrong = { ...english, words };
      const expected = `Error: Expected 2048 words separated by one space, got ${got}`;
      assert.strictEqual(yield* defectOf(Mnemonic.generate(wrong)), expected);
      assert.strictEqual(yield* defectOf(given(legal, wrong)), expected);
      // whatever the phrase is
      assert.strictEqual(yield* defectOf(given("one", wrong)), expected);
    }),
  );
});

describe("Mnemonic.toSeed", () => {
  it.effect("a passphrase that is no string is a defect, and never the text of one", () =>
    Effect.gen(function* () {
      const phrase = yield* given(legal, english);
      for (const value of [undefined, null, 12, { secret: 1 }]) {
        const options = { passphrase: Redacted.make(value) as never };
        const message = `Error: Expected a passphrase that is a string, got ${typeof value}: check where it is read from, such as a variable that is not set`;
        assert.strictEqual(yield* defectOf(Mnemonic.toSeed(phrase, options)), message);
        assert.strictEqual(
          yield* defectOf(Signer.accounts.pipe(Effect.provide(Mnemonic.signer(phrase, options)))),
          message,
        );
      }
      // the text is a passphrase as another, and so is none
      const seeds = yield* Effect.forEach([{}, { passphrase: Redacted.make("") }], (options) =>
        Mnemonic.toSeed(phrase, options),
      );
      assert.deepStrictEqual(Redacted.value(seeds[0]!), Redacted.value(seeds[1]!));
      yield* Mnemonic.toSeed(phrase, { passphrase: Redacted.make("undefined") });
    }),
  );

  it.effect("a phrase or a passphrase that was wiped is a defect that says which", () =>
    Effect.gen(function* () {
      const phrase = yield* given(legal, english);
      const passphrase = Redacted.make("TREZOR");
      const Accounts = Mnemonic.signer(phrase, { passphrase });
      const accounts = Signer.accounts.pipe(Effect.provide(Accounts));
      yield* accounts;
      Redacted.wipeUnsafe(passphrase);
      const passphraseGone = "Error: The passphrase cannot be read: it was wiped";
      assert.strictEqual(yield* defectOf(Mnemonic.toSeed(phrase, { passphrase })), passphraseGone);
      // the layer that was built before is built again
      assert.strictEqual(yield* defectOf(accounts), passphraseGone);
      Redacted.wipeUnsafe(phrase);
      const phraseGone = 'Error: Unable to get redacted value with label: "mnemonic"';
      assert.strictEqual(yield* defectOf(Mnemonic.toSeed(phrase)), phraseGone);
      assert.strictEqual(
        yield* defectOf(Signer.accounts.pipe(Effect.provide(Mnemonic.signer(phrase)))),
        phraseGone,
      );
    }),
  );
});
