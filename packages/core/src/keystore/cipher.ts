/** The two steps of a keystore: a key made of the password, and AES with that key. */
import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { scryptAsync } from "@noble/hashes/scrypt.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { Effect } from "effect";
import * as WebCrypto from "effect/crypto/WebCrypto";
import * as Bytes from "../crypto/bytes.ts";
import * as Hash from "../primitives/Hash.ts";
import type { Kdf } from "./file.ts";

/**
 * The 32 bytes a password gives, slowly: that is what they are for. The work is cut in slices of
 * 10 ms, so that a page stays alive meanwhile, and scrypt stops when its fiber is interrupted.
 */
export const derived = (kdf: Kdf, password: string): Effect.Effect<Uint8Array> =>
  Effect.promise((signal) =>
    kdf.name === "scrypt"
      ? scryptAsync(password, kdf.salt, {
          N: kdf.N,
          r: kdf.r,
          p: kdf.p,
          dkLen: 32,
          onProgress: () => signal.throwIfAborted(),
        })
      : pbkdf2Async(sha256, password, kdf.salt, { c: kdf.c, dkLen: 32 }),
  );

/** What says that a password is the one of a file: 64 lowercase digits, with no prefix. */
export const macOf = (derived: Uint8Array, ciphertext: Uint8Array): string =>
  Hash.keccak256(Bytes.concat([derived.subarray(16), ciphertext])).slice(2);

/** AES-128-CTR, which is its own inverse: it encrypts, and it decrypts. */
export const aes = (
  derived: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array,
): Effect.Effect<Uint8Array> =>
  Effect.flatMap(Effect.service(WebCrypto.WebCrypto), ({ subtle }) =>
    // a page that is not served over HTTPS has none, whatever its type says
    (subtle as typeof subtle | undefined) === undefined
      ? Effect.die(
          new Error(
            "crypto.subtle is not available: a browser gives it to pages of https and of localhost only",
          ),
        )
      : Effect.promise(async () => {
          const key = await subtle.importKey(
            "raw",
            Uint8Array.from(derived.subarray(0, 16)),
            "AES-CTR",
            false,
            ["encrypt"],
          );
          const counter = { name: "AES-CTR", counter: Uint8Array.from(iv), length: 128 };
          return new Uint8Array(await subtle.encrypt(counter, key, Uint8Array.from(data)));
        }),
  );
