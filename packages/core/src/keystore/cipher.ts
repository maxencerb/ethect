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

/** The secret bytes `make` gives, wiped when nobody waits for them any more. */
const secret = (make: (signal: AbortSignal) => Promise<Uint8Array>): Effect.Effect<Uint8Array> =>
  Effect.promise(async (signal) => {
    const bytes = await make(signal);
    if (signal.aborted) bytes.fill(0);
    return bytes;
  });

/**
 * The 32 bytes a password gives, slowly: that is what they are for. scrypt runs here, in slices of
 * 10 ms, and stops when its fiber is interrupted. PBKDF2 is the work of `subtle`, on a thread of
 * its own.
 */
export const derived = (
  subtle: SubtleCrypto,
  kdf: Kdf,
  password: string,
): Effect.Effect<Uint8Array> =>
  secret(async (signal) => {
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
  });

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
export const aes = (
  subtle: SubtleCrypto,
  derived: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array,
): Effect.Effect<Uint8Array> =>
  secret(async () => {
    const raw = given(derived.subarray(0, 16));
    const key = await subtle.importKey("raw", raw, "AES-CTR", false, ["encrypt"]);
    const counter = { name: "AES-CTR", counter: given(iv), length: 128 };
    return new Uint8Array(await subtle.encrypt(counter, key, given(data)));
  });
