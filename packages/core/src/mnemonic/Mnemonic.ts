/**
 * Seed phrases: a new one, one that someone gives, the seed and the keys it holds, and its
 * accounts as a signer. BIP-39 says what the words are, BIP-32 how the keys are derived.
 *
 * A phrase, a passphrase, a seed and a key are each a `Redacted`: none is written by a log, a
 * span or a failure. Nothing here asks a node anything.
 */
import { type Brand, Effect, Layer, Predicate, Redacted, Result } from "effect";
import { randomBytes } from "../crypto/random.ts";
import { reveal, revealText, textOf } from "../internal/secret.ts";
import type * as Address from "../primitives/Address.ts";
import * as Hex from "../primitives/Hex.ts";
import * as Signer from "../signer/Signer.ts";
import { derived } from "./derivation.ts";
import { MnemonicError } from "./errors.ts";
import { addressUnder, keyUnder, xprvOf, xpubOf, xpubUnder } from "./extended.ts";
import { checked, COUNTS, fromEntropy, seedOf, wrongCount } from "./phrase.ts";

export { MnemonicError as Error } from "./errors.ts";

/** A word list of BIP-39. Each is an entry point of its own: `@ethect/core/mnemonic/english`. */
export interface Wordlist {
  /** What the list is called in a failure: `"English"`. */
  readonly name: string;
  /** The 2048 words in their order, with one space between two. Any other text is a defect. */
  readonly words: string;
  /** What goes between two words of a phrase: a space, or U+3000 in Japanese. */
  readonly separator: string;
}

/**
 * A phrase that was checked: its words are of the list, and its checksum holds. {@link make}
 * and {@link generate} are the two ways to one.
 */
export type Mnemonic = Redacted.Redacted<string> & Brand.Brand<"Mnemonic">;

/** What a seed is made with, beside the phrase. */
export interface Options {
  /**
   * The passphrase of BIP-39, the "25th word". A wrong one does not fail: it gives other
   * accounts. One that holds no string, as a variable that is not set, is a defect.
   */
  readonly passphrase?: Redacted.Redacted<string>;
}

/** Marks a phrase as checked. The label is what says which secret it was once it is wiped. */
const phraseOf = (phrase: string) => Redacted.make(phrase, { label: "mnemonic" }) as Mnemonic;

/**
 * A new seed phrase each time it is run, of 12 words or as many as asked. Its random bytes are
 * those of Effect's `WebCrypto` reference, `globalThis.crypto` unless a program replaces it.
 */
export const generate = (
  wordlist: Wordlist,
  { words = 12 }: { readonly words?: 12 | 15 | 18 | 21 | 24 } = {},
): Effect.Effect<Mnemonic> =>
  // fewer words would be a phrase that can be guessed
  COUNTS.includes(words)
    ? Effect.map(randomBytes((words / 3) * 4), (entropy) =>
        phraseOf(fromEntropy(entropy, wordlist)),
      )
    : Effect.die(new Error(wrongCount(words)));

/**
 * Checks a seed phrase someone gives: how many words it has, that each is of the list, and that
 * the checksum holds. It normalizes Unicode as BIP-39 does (NFKD), then puts capitals and
 * extra spaces right.
 */
export const make = (
  phrase: Redacted.Redacted<string>,
  wordlist: Wordlist,
): Effect.Effect<Mnemonic, MnemonicError> =>
  Effect.suspend(() =>
    Effect.fromResult(Result.map(checked(revealText(phrase), wordlist), phraseOf)),
  );

/**
 * The seed of a phrase: 64 bytes, all its keys are derived from. It is made to be slow, a few
 * milliseconds of work: a program that derives many keys makes it once.
 */
export const toSeed = (
  mnemonic: Mnemonic,
  { passphrase }: Options = {},
): Effect.Effect<Redacted.Redacted<Uint8Array>> =>
  Effect.sync(() =>
    Redacted.make(
      seedOf(
        Redacted.value(mnemonic),
        passphrase === undefined ? "" : textOf("passphrase", passphrase),
      ),
      { label: "seed" },
    ),
  );

/** `m/44'/60'/0'/0/<index>`: where MetaMask, Foundry and viem derive the account at `index`. */
export const path = (index: number): string => `m/44'/60'/0'/0/${index}`;

/** The bytes of a seed. What holds none is a seed of no byte, which is refused. */
const bytesOf = (seed: Redacted.Redacted<Uint8Array>): Uint8Array => {
  const bytes = reveal(seed);
  return Predicate.isUint8Array(bytes) ? bytes : new Uint8Array();
};

/** A key as a secret. Its bytes are wiped. */
const keyOf = (key: Uint8Array): Redacted.Redacted<string> => {
  const hex = Hex.fromBytes(key);
  key.fill(0);
  return Redacted.make<string>(hex);
};

/**
 * The private key at a path of a seed, as `Signer.privateKey` and `SignOnly.privateKey` take it. Of
 * a phrase: `Mnemonic.privateKey(yield* Mnemonic.toSeed(phrase), Mnemonic.path(0))`.
 *
 * Fails with `InvalidPath` on what is no path, and with `InvalidSeed` on a seed that gives
 * no master key, including one whose bytes have been wiped.
 */
export const privateKey = (
  seed: Redacted.Redacted<Uint8Array>,
  path: string,
): Effect.Effect<Redacted.Redacted<string>, MnemonicError> =>
  Effect.suspend(() => Effect.fromResult(Result.map(derived(bytesOf(seed), path), keyOf)));

/**
 * The extended private key at a path of a seed, `xprv…`: all the keys below that path, and no other
 * of the phrase. It is a secret, as the phrase is. For the addresses of {@link path}, the path is
 * `m/44'/60'/0'/0`.
 */
export const xprv = (
  seed: Redacted.Redacted<Uint8Array>,
  path: string,
): Effect.Effect<Redacted.Redacted<string>, MnemonicError> =>
  Effect.suspend(() =>
    Effect.fromResult(
      Result.map(xprvOf(bytesOf(seed), path), (text) => Redacted.make(text, { label: "xprv" })),
    ),
  );

/**
 * The extended public key of an extended private one, `xpub…`: the address of every key below it that is
 * not hardened, and no key. Whoever has it sees all these accounts. With it and one private key right
 * below it, they have them all.
 */
export const xpub = (xprv: Redacted.Redacted<string>): Effect.Effect<string, MnemonicError> =>
  Effect.suspend(() => Effect.fromResult(xpubOf(revealText(xprv))));

/**
 * The address of the account at `index` under an extended public key, an `xpub…`. No secret is
 * needed. Under the one of `m/44'/60'/0'/0`, it is the address of `Mnemonic.path(index)`.
 *
 * Fails with `InvalidExtendedKey` on what is no `xpub…`, and with `InvalidPath` on an index that is not
 * a whole number from 0 to 2^31 - 1.
 */
export const address = (
  xpub: string,
  index: number,
): Effect.Effect<Address.Address, MnemonicError> =>
  Effect.suspend(() => Effect.fromResult(addressUnder(xpub, index)));

/**
 * The extended public key at a path under another one, where `m` is the one given: `m/0` of the key of an
 * account, as a hardware wallet exports it. Fails with `Hardened` on a path with a hardened index.
 */
export const xpubAt = (xpub: string, path: string): Effect.Effect<string, MnemonicError> =>
  Effect.suspend(() => Effect.fromResult(xpubUnder(xpub, path)));

/** The private key at a path under an extended private key, where `m` is the one given: `m/7`. */
export const privateKeyAt = (
  xprv: Redacted.Redacted<string>,
  path: string,
): Effect.Effect<Redacted.Redacted<string>, MnemonicError> =>
  Effect.suspend(() => Effect.fromResult(Result.map(keyUnder(revealText(xprv), path), keyOf)));

/**
 * The accounts of a phrase as one signer: each path is an account, `from` picks one, and the
 * first is the one that signs when nothing says. What it provides is what `Signer.privateKey`
 * does, and `nonces` is its option too. Fails with `InvalidPath` on what is no path.
 */
export const signer = (
  mnemonic: Mnemonic,
  {
    paths = [path(0)],
    nonces,
    ...options
  }: Options &
    Signer.LocalOptions & {
      /** One account per path, in order. Default `[Mnemonic.path(0)]`. */
      readonly paths?: ReadonlyArray<string>;
    } = {},
): Layer.Layer<Layer.Success<ReturnType<typeof Signer.privateKey>>, MnemonicError> =>
  Layer.unwrap(
    Effect.gen(function* () {
      const keys = yield* Effect.acquireUseRelease(
        toSeed(mnemonic, options),
        (seed) => Effect.forEach(paths, (path) => privateKey(seed, path)),
        // this seed is the signer's own, and nothing else is derived from it
        (seed) => Effect.sync(() => Redacted.value(seed).fill(0)),
      );
      const local = nonces === undefined ? {} : { nonces };
      // A key that was derived is a key: its signer cannot refuse it.
      return Signer.all(keys.map((key) => Layer.orDie(Signer.privateKey(key, local))));
    }),
  );
