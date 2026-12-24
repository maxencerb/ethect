import { Effect } from "effect";
import * as WebCrypto from "effect/crypto/WebCrypto";

/**
 * Runs an effect whose random bytes are `bytes`, and notes how many it asked for. The bytes are
 * put in the array that is given, and nothing is returned: only the array counts.
 */
export const drawing =
  (bytes: Uint8Array, asked: Array<number> = []) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, WebCrypto.WebCrypto, {
      getRandomValues: (into: Uint8Array) => {
        asked.push(into.length);
        into.set(bytes);
      },
    } as unknown as Crypto);
