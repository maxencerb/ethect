import { secp256k1 } from "@noble/curves/secp256k1.js";
import { Effect, Redacted } from "effect";
import { randomBytes } from "../../crypto/random.ts";
import * as Hex from "../../primitives/Hex.ts";

/**
 * Makes a new private key each time it is run, as `Signer.privateKey` takes it. Its random bytes are
 * those of Effect's `WebCrypto` reference, `globalThis.crypto` unless a program replaces it.
 */
export const generatePrivateKey: Effect.Effect<Redacted.Redacted<string>> = Effect.map(
  // 48 bytes for a key of 32: reduced to the order of the curve, they favour no key
  randomBytes(48),
  (bytes) => Redacted.make(Hex.fromBytes(secp256k1.utils.randomSecretKey(bytes))),
);
