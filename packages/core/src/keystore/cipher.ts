/** The two steps of a keystore: a key made of the password, and AES with that key. */
import { scryptAsync } from "@noble/hashes/scrypt.js";
import { Effect } from "effect";
import * as WebCrypto from "effect/crypto/WebCrypto";
import * as Bytes from "../crypto/bytes.ts";
import * as Hash from "../primitives/Hash.ts";
import type { Kdf } from "./file.ts";

/**
 * What encrypts, from the `WebCrypto` reference. It is looked for before any work of a password:
 * a page that is not served over HTTPS has none, whatever its type says.
 */
export const subtleCrypto = (): Effect.Effect<SubtleCrypto> =>
  Effect.flatMap(Effect.service(WebCrypto.WebCrypto), (crypto) => {
    const subtle = (crypto as Partial<Crypto> | undefined)?.subtle;
    return subtle === undefined
      ? Effect.die(
          new Error(
            "crypto.subtle is not available: a browser gives it to pages of https and of localhost only",
          ),
        )
      : Effect.succeed(subtle);
  });

/** The name of a new file. Where there is a `subtle`, there is a `randomUUID`. */
export const uuid = (): Effect.Effect<string> =>
  Effect.map(Effect.service(WebCrypto.WebCrypto), (crypto) => crypto.randomUUID());

/** Bytes as `SubtleCrypto` takes them. It is given them as they are: a copy would not be wiped. */
const given = (bytes: Uint8Array) => bytes as Uint8Array<ArrayBuffer>;

/** Makes secret bytes. The signal is aborted when nobody waits for them any more. */
export type Making = (signal: AbortSignal) => Uint8Array | Promise<Uint8Array>;

/**
 * Runs `use` with secret bytes, which are wiped after, whatever happens: also those that are there
 * once nobody waits for them.
 */
export const wiping = <A, E>(
  make: Making,
  use: (bytes: Uint8Array) => Effect.Effect<A, E>,
): Effect.Effect<A, E> =>
  Effect.suspend(() => {
    let held: Uint8Array | undefined;
    let over = false;
    const made = Effect.promise(async (signal) => {
      held = await make(signal);
      if (over) held.fill(0);
      return held;
    });
    // around both: between the bytes and their use, an interrupt would leave them
    return Effect.ensuring(
      Effect.flatMap(made, use),
      Effect.sync(() => {
        over = true;
        held?.fill(0);
      }),
    );
  });

/**
 * The 32 bytes a password gives, slowly: that is what they are for. scrypt runs here, in slices of
 * 10 ms, and stops when its fiber is interrupted. PBKDF2 is the work of `subtle`, on a thread of
 * its own.
 */
export const derived =
  (subtle: SubtleCrypto, kdf: Kdf, password: string): Making =>
  async (signal) => {
    const text = new TextEncoder().encode(password);
    try {
      return await (kdf.name === "scrypt"
        ? scryptAsync(text, kdf.salt, {
            N: kdf.N,
            r: kdf.r,
            p: kdf.p,
            dkLen: 32,
            onProgress: () => signal.throwIfAborted(),
          })
        : pbkdf2(subtle, text, kdf.salt, kdf.c));
    } finally {
      text.fill(0);
    }
  };

const pbkdf2 = async (
  subtle: SubtleCrypto,
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> => {
  const key = await subtle.importKey("raw", given(password), "PBKDF2", false, ["deriveBits"]);
  const algorithm = { name: "PBKDF2", hash: "SHA-256", salt: given(salt), iterations };
  return new Uint8Array(await subtle.deriveBits(algorithm, key, 256));
};

/** What says that a password is the one of a file: 64 lowercase digits, with no prefix. */
export const macOf = (derived: Uint8Array, ciphertext: Uint8Array): string => {
  const held = Bytes.concat([derived.subarray(16), ciphertext]);
  const mac = Hash.keccak256(held).slice(2);
  held.fill(0);
  return mac;
};

/** AES-128-CTR, which is its own inverse: it encrypts, and it decrypts. */
export const aes = async (
  subtle: SubtleCrypto,
  derived: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array,
): Promise<Uint8Array> => {
  const raw = given(derived.subarray(0, 16));
  const key = await subtle.importKey("raw", raw, "AES-CTR", false, ["encrypt"]);
  const counter = { name: "AES-CTR", counter: given(iv), length: 128 };
  return new Uint8Array(await subtle.encrypt(counter, key, given(data)));
};
