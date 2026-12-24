import { Effect } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as WebCrypto from "effect/crypto/WebCrypto";

/**
 * Random bytes a key can be made of, from the `WebCrypto` reference: `globalThis.crypto`, or what
 * replaces it. It fills the bytes made here: what it returns is not read.
 */
export const randomBytes = (size: number): Effect.Effect<Uint8Array> =>
  Effect.map(Effect.service(WebCrypto.WebCrypto), (crypto) => filled(crypto, size));

/** A UUID of version 4, from the same bytes. */
export const uuid = (): Effect.Effect<string> =>
  Effect.flatMap(Effect.service(WebCrypto.WebCrypto), (crypto) =>
    SecureRandom.make((size) => filled(crypto, size)).uuidV4(),
  );

const filled = (crypto: Crypto, size: number): Uint8Array => {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return bytes;
};
