/**
 * What the relay carries: a JSON text sealed with a key it does not have.
 *
 * ```text
 * 00 | iv (12 bytes) | ChaCha20-Poly1305 of the text, its tag included      in base64
 * ```
 *
 * The first byte is the type. Type 0 is for two sides that share a key, which is all that a
 * session needs. Type 2 is not sealed at all, and is for links between two apps of a phone: one
 * that comes through the relay is from anybody, and is not read.
 */
import { Effect, Redacted, Result } from "effect";
import { randomBytesUnsafe } from "effect/crypto/SecureRandom";
import * as Base64 from "effect/encoding/Base64";
import * as Cipher from "./cipher.ts";
import type { Key } from "./keys.ts";

const SHARED = 0;

/** Seals a text with an `iv`, which must never be used twice with a key. */
export const sealWith = (key: Key, iv: Uint8Array, text: string): string => {
  const sealed = Cipher.seal(Redacted.value(key), iv, new TextEncoder().encode(text));
  const envelope = new Uint8Array(1 + iv.length + sealed.length);
  envelope[0] = SHARED;
  envelope.set(iv, 1);
  envelope.set(sealed, 1 + iv.length);
  return Base64.encode(envelope);
};

/** Seals a text, with an `iv` drawn now. */
export const seal = (key: Key, text: string): Effect.Effect<string> =>
  Effect.sync(() => sealWith(key, randomBytesUnsafe(Cipher.NONCE), text));

const bytesOf = (message: string): Uint8Array | undefined =>
  Result.getOrUndefined(Base64.decodeLenient(message));

/** The text of an envelope, or `undefined` when it was not sealed with this key. */
export const open = (key: Key, message: string): string | undefined => {
  const bytes = bytesOf(message);
  if (bytes === undefined || bytes[0] !== SHARED) return undefined;
  if (bytes.length < 1 + Cipher.NONCE + Cipher.TAG) return undefined;
  const text = Cipher.open(
    Redacted.value(key),
    bytes.subarray(1, 1 + Cipher.NONCE),
    bytes.subarray(1 + Cipher.NONCE),
  );
  return text === undefined ? undefined : new TextDecoder().decode(text);
};

/**
 * What tells an envelope from every other: the tag it ends with, which is of its key, its `iv`
 * and its text. It is taken from the bytes, since the same ones can be written as another text.
 */
export const markOf = (message: string): string =>
  Base64.encode(bytesOf(message)?.subarray(-Cipher.TAG) ?? new Uint8Array());
