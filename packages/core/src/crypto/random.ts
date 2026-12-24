import { Effect } from "effect";
import * as WebCrypto from "effect/crypto/WebCrypto";

/**
 * Random bytes a key can be made of, from the `WebCrypto` reference: `globalThis.crypto`, or what
 * replaces it. It fills the bytes made here: what it returns is not read.
 */
export const randomBytes = (size: number): Effect.Effect<Uint8Array> =>
  Effect.map(Effect.service(WebCrypto.WebCrypto), (crypto) => {
    const bytes = new Uint8Array(size);
    crypto.getRandomValues(bytes);
    return bytes;
  });
