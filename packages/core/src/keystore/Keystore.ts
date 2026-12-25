/**
 * A private key in a file that a password opens: Web3 Secret Storage, version 3, which geth,
 * Foundry and ethers write and read.
 *
 * Both functions take and give the text of the file. Reading it, writing it and asking for the
 * password belong to the program. A password and a key are each a `Redacted`: neither is
 * written by a log, a span or a failure, nor is anything the file holds.
 */
import { Effect, Predicate, Redacted, Result } from "effect";
import { randomBytes } from "../crypto/random.ts";
import * as Secp256k1 from "../crypto/Secp256k1.ts";
import * as Hex from "../primitives/Hex.ts";
import { aes, derived, macOf, subtleCrypto, uuid } from "./cipher.ts";
import { KeystoreError } from "./errors.ts";
import { type Kdf, read } from "./file.ts";

export { KeystoreError as Error } from "./errors.ts";

const failed = (reason: KeystoreError["reason"], message: string) =>
  new KeystoreError({ reason, message });

/** Its message is the same for any key: it quotes nothing. */
const invalidKey = () => failed({ _tag: "InvalidKey" }, new Secp256k1.InvalidKey().message);

/**
 * The text of a password. What is no string is a defect: a variable that is not set would
 * encrypt a key with the password "undefined".
 */
const textOf = (password: Redacted.Redacted<string>): string => {
  const held = Result.try((): unknown => Redacted.value(password));
  if (Result.isFailure(held)) throw new Error("The password cannot be read: it was wiped");
  if (Predicate.isString(held.success)) return held.success;
  throw new Error(
    `Expected a password that is a string, got ${typeof held.success}: check where it is read from, such as a variable that is not set`,
  );
};

const addressOf = (key: Uint8Array) =>
  Effect.fromResult(
    Result.mapError(Result.flatMap(Secp256k1.publicKey(key), Secp256k1.address), invalidKey),
  );

/** A key with the zeros it starts with, which the first files of geth left out. */
const padded = (key: Uint8Array): Uint8Array => {
  const whole = new Uint8Array(32);
  whole.set(key, 32 - key.length);
  return whole;
};

/** Runs `use` with secret bytes, which are wiped after, whatever happens. */
const wiping = <A, E>(
  bytes: Uint8Array,
  use: (bytes: Uint8Array) => Effect.Effect<A, E>,
): Effect.Effect<A, E> =>
  Effect.ensuring(
    use(bytes),
    Effect.sync(() => bytes.fill(0)),
  );

/**
 * The private key a keystore holds, as `Signer.privateKey` and `SignOnly.privateKey` take it.
 * `file` is the text of the file. The password is checked before anything is decrypted, and the
 * address the file names, when it names one, against the key.
 */
export const decrypt = (
  file: string,
  password: Redacted.Redacted<string>,
): Effect.Effect<Redacted.Redacted<string>, KeystoreError> =>
  Effect.gen(function* () {
    const subtle = yield* subtleCrypto();
    const { kdf, iv, ciphertext, mac, address } = yield* Effect.fromResult(read(file));
    return yield* wiping(yield* derived(subtle, kdf, textOf(password)), (derived) =>
      Effect.gen(function* () {
        if (macOf(derived, ciphertext) !== mac)
          return yield* failed(
            { _tag: "WrongPassword" },
            "The password is not the one of this file, or the file was changed since it was written",
          );
        return yield* wiping(yield* aes(subtle, derived, iv, ciphertext), (held) =>
          wiping(padded(held), (key) =>
            Effect.gen(function* () {
              const owner = yield* addressOf(key);
              if (address !== undefined && address !== owner)
                return yield* failed(
                  { _tag: "AddressMismatch" },
                  "The address the file names is not the one of the key it holds",
                );
              return Redacted.make<string>(Hex.fromBytes(key));
            }),
          ),
        );
      }),
    );
  });

/** What geth asks for: a second of work and 256 MiB, for each password that is tried. */
const COST = { N: 2 ** 18, r: 8, p: 1 };

/** Hex with no prefix, as the format writes it. */
const digits = (bytes: Uint8Array): string => Hex.fromBytes(bytes).slice(2);

/**
 * The text of a new keystore that holds a private key, for {@link decrypt}, geth, Foundry and
 * ethers to read. Its salt is new each time, so the same key and password never give the same
 * file. Fails with `InvalidKey` on what is no key.
 */
export const encrypt = (
  key: Redacted.Redacted<string>,
  password: Redacted.Redacted<string>,
): Effect.Effect<string, KeystoreError> =>
  Effect.gen(function* () {
    const subtle = yield* subtleCrypto();
    const held = Result.getOrUndefined(Result.try((): unknown => Redacted.value(key)));
    const bytes = Secp256k1.privateKey(Predicate.isString(held) ? held : "");
    return yield* wiping(yield* Effect.fromResult(Result.mapError(bytes, invalidKey)), (key) =>
      Effect.gen(function* () {
        const address = yield* addressOf(key);
        const kdf: Kdf = { name: "scrypt", ...COST, salt: yield* randomBytes(32) };
        const iv = yield* randomBytes(16);
        const id = yield* uuid();
        return yield* wiping(yield* derived(subtle, kdf, textOf(password)), (derived) =>
          Effect.map(aes(subtle, derived, iv, key), (ciphertext) =>
            JSON.stringify({
              address: address.slice(2),
              crypto: {
                cipher: "aes-128-ctr",
                cipherparams: { iv: digits(iv) },
                ciphertext: digits(ciphertext),
                kdf: "scrypt",
                kdfparams: { dklen: 32, n: kdf.N, p: kdf.p, r: kdf.r, salt: digits(kdf.salt) },
                mac: macOf(derived, ciphertext),
              },
              id,
              version: 3,
            }),
          ),
        );
      }),
    );
  });
