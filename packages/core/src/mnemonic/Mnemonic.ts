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

/** What a secret holds. A secret that was wiped holds nothing any more. */
const reveal = (secret: Redacted.Redacted<unknown>): unknown =>
  Result.getOrUndefined(Result.try(() => Redacted.value(secret)));

/**
 * The text of a passphrase. What is no string is a defect: a variable that is not set would be
 * the passphrase "undefined", which opens a wallet of its own.
 */
const textOf = (passphrase: Redacted.Redacted<string>): string => {
  const held = Result.try((): unknown => Redacted.value(passphrase));
  if (Result.isFailure(held)) throw new Error("The passphrase cannot be read: it was wiped");
  if (Predicate.isString(held.success)) return held.success;
  throw new Error(
    `Expected a passphrase that is a string, got ${typeof held.success}: check where it is read from, such as a variable that is not set`,
  );
};

/**
 * A new phrase each time it is run, of 12 words or as many as asked. Its random bytes are those
 * of Effect's `WebCrypto` reference, `globalThis.crypto` unless a program replaces it.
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
      seedOf(Redacted.value(mnemonic), passphrase === undefined ? "" : textOf(passphrase)),
      { label: "seed" },
    ),
  );

/** `m/44'/60'/0'/0/<index>`: where MetaMask, Foundry and viem derive the account at `index`. */
export const path = (index: number): string => `m/44'/60'/0'/0/${index}`;

/**
 * The private key at a path of a seed, as `Signer.privateKey` and `SignOnly.privateKey` take it. Of
 * a phrase: `Mnemonic.privateKey(yield* Mnemonic.toSeed(phrase), Mnemonic.path(0))`.
 *
 * Fails with `InvalidPath` on what is no path, and with `InvalidSeed` on a seed that BIP-32
 * does not take: one of {@link toSeed} never is.
 */
export const privateKey = (
  seed: Redacted.Redacted<Uint8Array>,
  path: string,
): Effect.Effect<Redacted.Redacted<string>, MnemonicError> =>
  Effect.suspend(() => {
    const bytes = reveal(seed);
    return Effect.fromResult(
      Result.map(derived(Predicate.isUint8Array(bytes) ? bytes : new Uint8Array(), path), (key) => {
        const hex = Hex.fromBytes(key);
        key.fill(0);
        return Redacted.make(hex);
      }),
    );
  });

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
      return Signer.all(...keys.map((key) => Layer.orDie(Signer.privateKey(key, local))));
    }),
  );
