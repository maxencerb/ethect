/**
 * ChaCha20-Poly1305 (RFC 8439), what every message of WalletConnect is sealed with. The one file
 * that knows whose implementation it is: `effect/crypto/Aead` has the same one, and WebCrypto has
 * none in most browsers.
 */
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";

/** The size of the nonce, the `iv` of an envelope. */
export const NONCE = 12;
/** The size of the tag at the end of what is sealed. */
export const TAG = 16;

export const seal = (key: Uint8Array, nonce: Uint8Array, plain: Uint8Array): Uint8Array =>
  chacha20poly1305(key, nonce).encrypt(plain);

/** What was sealed, or `undefined` when it was sealed with another key, or changed since. */
export const open = (
  key: Uint8Array,
  nonce: Uint8Array,
  sealed: Uint8Array,
): Uint8Array | undefined => {
  try {
    return chacha20poly1305(key, nonce).decrypt(sealed);
  } catch {
    return undefined;
  }
};
