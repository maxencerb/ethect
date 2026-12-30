/*!
 * Ported from @scure/bip39.
 *
 * The MIT License (MIT)
 *
 * Copyright (c) 2022 Patricio Palladino, Paul Miller (paulmillr.com)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the “Software”), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */
/**
 * BIP-39: random bytes as words, and words as the seed of a wallet. The words hold the bytes and
 * a checksum of them, 11 bits a word: a word mistyped or two swapped are found out.
 */
import { pbkdf2 } from "@noble/hashes/pbkdf2.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { Result } from "effect";
import * as Bytes from "../crypto/bytes.ts";
import * as Hex from "../primitives/Hex.ts";
import { MnemonicError } from "./errors.ts";
import type { Wordlist } from "./Mnemonic.ts";

/** How many words a phrase has. Each three of them hold 32 bits, and one of the checksum. */
export const COUNTS: ReadonlyArray<number> = [12, 15, 18, 21, 24];

/** What a phrase of another length is told. */
export const wrongCount = (count: number): string =>
  `Expected 12, 15, 18, 21 or 24 words, got ${count}`;

/** The form BIP-39 compares and hashes text in: an accent is a character of its own. */
const normalized = (text: string): string => text.normalize("NFKD");

/**
 * The words of a list, in their order. Anything but 2048 of them is a mistake of the program, and
 * a defect: a word that is not there would be written as nothing, in the phrase of every user.
 */
const wordsIn = ({ words }: Wordlist): ReadonlyArray<string> => {
  const list = words.split(" ");
  const wrong = list.filter((word) => !/^\S+$/.test(word)).length;
  if (list.length === 2048 && wrong === 0) return list;
  const got =
    list.length === 2048 ? `2048, ${wrong} of them empty or with a line break` : list.length;
  throw new Error(`Expected 2048 words separated by one space, got ${got}`);
};

/** The words of random bytes: 3 for each 4 bytes. */
const wordsOf = (entropy: Uint8Array, list: ReadonlyArray<string>): ReadonlyArray<string> => {
  const count = (entropy.length / 4) * 3;
  const checksumBits = count / 3;
  const checksum = sha256(entropy)[0]! >> (8 - checksumBits);
  const bits = (BigInt(Hex.fromBytes(entropy)) << BigInt(checksumBits)) | BigInt(checksum);
  return Array.from(
    { length: count },
    (_, index) => list[Number((bits >> BigInt(11 * (count - 1 - index))) & 0x7ffn)]!,
  );
};

/** The phrase of random bytes, 4 for each 3 words. They are the phrase too, and are wiped. */
export const fromEntropy = (entropy: Uint8Array, wordlist: Wordlist): string => {
  const words = wordsOf(entropy, wordsIn(wordlist));
  entropy.fill(0);
  return words.join(wordlist.separator);
};

/**
 * A phrase as its list writes it, or why it is none. Capitals and spaces are put right first.
 * An unknown word is named by its place alone. A wrong checksum says nothing of which word.
 */
export const checked = (
  phrase: string,
  wordlist: Wordlist,
): Result.Result<string, MnemonicError> => {
  const { name, separator } = wordlist;
  const list = wordsIn(wordlist);
  const fail = (reason: MnemonicError["reason"], message: string) =>
    Result.fail(new MnemonicError({ reason, message }));
  // normalised, the ideographic space of a Japanese phrase is a space
  const given = normalized(phrase).toLowerCase().split(/\s+/).filter(Boolean);
  if (!COUNTS.includes(given.length)) return fail({ _tag: "WordCount" }, wrongCount(given.length));
  const indexes = given.map((word) => list.indexOf(word));
  const unknown = indexes.indexOf(-1);
  if (unknown !== -1)
    return fail(
      { _tag: "UnknownWord" },
      `Word ${unknown + 1} of ${given.length} is not in the ${name} word list`,
    );
  const bits = indexes.reduce((bits, index) => (bits << 11n) | BigInt(index), 0n);
  const checksumBits = given.length / 3;
  const entropy = Bytes.fromDigits(
    (bits >> BigInt(checksumBits)).toString(16).padStart(checksumBits * 8, "0"),
  );
  // The last word is the only one that holds the checksum.
  const last = wordsOf(entropy, list).at(-1);
  entropy.fill(0);
  return last === given.at(-1)
    ? Result.succeed(given.join(separator))
    : fail(
        { _tag: "Checksum" },
        `All ${given.length} words are in the ${name} word list, and their checksum is wrong: a word is another one of the list, or two are swapped`,
      );
};

/** The 64 bytes of the seed of a phrase: 2048 rounds of PBKDF2, a few milliseconds. */
export const seedOf = (phrase: string, passphrase: string): Uint8Array =>
  pbkdf2(sha512, normalized(phrase), normalized(`mnemonic${passphrase}`), { c: 2048, dkLen: 64 });
