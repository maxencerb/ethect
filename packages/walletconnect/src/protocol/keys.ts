/**
 * The keys of a connection. All are 32 bytes, and written as 64 hex characters.
 *
 * ```text
 * pairing   a random key, in the code the wallet scans
 * session   HKDF-SHA256 of the X25519 agreement of one key pair of each side
 * topic     the SHA-256 of a key: where the messages sealed with it are left
 * ```
 *
 * A key is a `Redacted`: none is in a log, in a failure or in a span.
 */
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { Effect, Redacted } from "effect";
import { randomBytesUnsafe } from "effect/crypto/SecureRandom";
import * as Hex from "effect/encoding/Hex";

/** 32 bytes nobody is shown. */
export type Key = Redacted.Redacted<Uint8Array>;

export interface KeyPair {
  readonly secret: Key;
  /** As it is told to the other side: hex, with no `0x`. */
  readonly public: string;
}

export const make = (bytes: Uint8Array): Key => Redacted.make(bytes, { label: "key" });

/** A key drawn now. */
export const random: Effect.Effect<Key> = Effect.sync(() => make(randomBytesUnsafe(32)));

export const pairOf = (secret: Key): KeyPair => ({
  secret,
  public: Hex.encode(x25519.getPublicKey(Redacted.value(secret))),
});

/** A key pair drawn now: a new one for each connection, on each side. */
export const pair: Effect.Effect<KeyPair> = Effect.map(random, pairOf);

/**
 * The key two sides share, each from its own secret and the other's public key. There is none for
 * the few public keys that give the same one whatever the secret (RFC 7748, 6.1): whoever sends one
 * of those would have anybody read the session.
 */
export const agree = (secret: Key, publicKey: Uint8Array): Key | undefined => {
  try {
    const shared = x25519.getSharedSecret(Redacted.value(secret), publicKey);
    return make(hkdf(sha256, shared, undefined, undefined, 32));
  } catch {
    return undefined;
  }
};

/** Where the messages sealed with a key are left. */
export const topicOf = (key: Key): string => Hex.encode(sha256(Redacted.value(key)));
