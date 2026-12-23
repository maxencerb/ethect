/**
 * Seed phrases: a new one, one that someone gives, the seed and the keys it holds, and its
 * accounts as a signer. BIP-39 says what the words are, BIP-32 how the keys are derived.
 *
 * A phrase, a passphrase, a seed and a key are each a `Redacted`: none is written by a log, a
 * span or a failure. Nothing here asks a node anything.
 */
import { type Brand, Effect, Layer, Predicate, Redacted, Result } from "effect";
import { randomBytes } from "../crypto/random.ts";
import * as Hex from "../primitives/Hex.ts";
import * as Signer from "../signer/Signer.ts";
import { derived } from "./derivation.ts";
import { MnemonicError } from "./errors.ts";
import { checked, fromEntropy, seedOf } from "./phrase.ts";

export { MnemonicError as Error } from "./errors.ts";

/** A word list of BIP-39. Each is an entry point of its own: `@ethect/core/mnemonic/english`. */
export interface Wordlist {
  /** What the list is called in a failure: `"English"`. */
  readonly name: string;
  /** The 2048 words in their order, with a space between two. */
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
   * The passphrase of BIP-39, the "25th word". Another one is another wallet: nothing can say
   * that it is wrong.
   */
  readonly passphrase?: Redacted.Redacted<string>;
}

/** Marks a phrase as checked. */
const phraseOf = (phrase: string) => Redacted.make(phrase) as Mnemonic;

/** What a secret holds. A secret that was wiped holds nothing any more. */
const reveal = (secret: Redacted.Redacted<unknown>): unknown =>
  Result.getOrUndefined(Result.try(() => Redacted.value(secret)));

/**
 * A new phrase each time it is run, of 12 words or as many as asked. Its random bytes are those
 * of Effect's `WebCrypto` reference, `globalThis.crypto` unless a program replaces it.
 */
export const generate = (
  wordlist: Wordlist,
  { words = 12 }: { readonly words?: 12 | 15 | 18 | 21 | 24 } = {},
): Effect.Effect<Mnemonic> =>
  Effect.map(randomBytes((words / 3) * 4), (entropy) => phraseOf(fromEntropy(entropy, wordlist)));

/**
 * Checks a phrase someone gives: how many words it has, that each is of the list, and that the
 * checksum holds. Capitals and extra spaces are put right, nothing else is.
 */
export const make = (
  phrase: Redacted.Redacted<string>,
  wordlist: Wordlist,
): Effect.Effect<Mnemonic, MnemonicError> =>
  Effect.suspend(() => {
    const text = reveal(phrase);
    return Effect.fromResult(
      Result.map(checked(Predicate.isString(text) ? text : "", wordlist), phraseOf),
    );
  });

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
      seedOf(Redacted.value(mnemonic), passphrase === undefined ? "" : Redacted.value(passphrase)),
    ),
  );

/** `m/44'/60'/0'/0/<index>`: where MetaMask, Foundry and viem derive the account at `index`. */
export const path = (index: number): string => `m/44'/60'/0'/0/${index}`;

/**
 * The private key at a path of a seed, as `Signer.privateKey` and `Signing.privateKey` take it.
 * Fails with `"InvalidPath"` on what is no path, and with `"InvalidSeed"` on a seed that BIP-32
 * does not take: one of {@link toSeed} never is.
 */
export const privateKey = (
  seed: Redacted.Redacted<Uint8Array>,
  path: string,
): Effect.Effect<Redacted.Redacted<string>, MnemonicError> =>
  Effect.suspend(() => {
    const bytes = reveal(seed);
    return Effect.fromResult(
      Result.map(derived(Predicate.isUint8Array(bytes) ? bytes : new Uint8Array(), path), (key) =>
        Redacted.make(Hex.fromBytes(key)),
      ),
    );
  });

/**
 * The accounts of a phrase as one signer: each path is an account, `from` picks one, and the
 * first is the one that signs when nothing says. What it provides is what `Signer.privateKey`
 * does, and `nonces` is its option too. Fails with `"InvalidPath"` on what is no path.
 */
export const signer = (
  mnemonic: Mnemonic,
  options: Options &
    Signer.LocalOptions & {
      /** One account per path, in order. Default `[Mnemonic.path(0)]`. */
      readonly paths?: ReadonlyArray<string>;
    } = {},
): Layer.Layer<Layer.Success<ReturnType<typeof Signer.privateKey>>, MnemonicError> =>
  Layer.unwrap(
    Effect.gen(function* () {
      const seed = yield* toSeed(mnemonic, options);
      const keys = yield* Effect.forEach(options.paths ?? [path(0)], (path) =>
        privateKey(seed, path),
      );
      // A key that was derived is a key: its signer cannot refuse it.
      return Signer.all(...keys.map((key) => Layer.orDie(Signer.privateKey(key, options))));
    }),
  );
