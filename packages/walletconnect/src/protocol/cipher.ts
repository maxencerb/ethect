/**
 * ChaCha20-Poly1305 (RFC 8439), what every message of WalletConnect is sealed with. It is the code
 * that `effect/crypto/Aead` runs on every platform, for WebCrypto has none in most browsers.
 */
import { chacha20Poly1305 } from "effect/crypto/Aead";

/** The size of the nonce, the `iv` of an envelope. */
export const NONCE = 12;
/** The size of the tag at the end of what is sealed. */
export const TAG = 16;

const { decrypt, encrypt } = chacha20Poly1305.implementation!;
const nothing = new Uint8Array();

export const seal = (key: Uint8Array, nonce: Uint8Array, plain: Uint8Array): Uint8Array =>
  encrypt(key, nonce, plain, nothing);

/** What was sealed, or `undefined` when it was sealed with another key, or changed since. */
export const open = (
  key: Uint8Array,
  nonce: Uint8Array,
  sealed: Uint8Array,
): Uint8Array | undefined => decrypt(key, nonce, sealed, nothing);
