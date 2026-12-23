import { Effect } from "effect";
import * as WebCrypto from "effect/crypto/WebCrypto";

/** Random bytes a key can be made of, from the `WebCrypto` reference: `globalThis.crypto`, or what replaces it. */
export const randomBytes = (size: number): Effect.Effect<Uint8Array> =>
  Effect.map(Effect.service(WebCrypto.WebCrypto), (crypto) =>
    crypto.getRandomValues(new Uint8Array(size)),
  );
