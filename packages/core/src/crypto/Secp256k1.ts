/**
 * secp256k1, the curve Ethereum signs on. A private key and a digest give a
 * signature. A signature and its digest give back the address that signed.
 *
 * A private key is taken as bytes, and nothing here keeps it or writes it.
 */
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { Result } from "effect";
import { typed } from "../internal/quoted.ts";
import type * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import { addressOf } from "./addressOf.ts";
import * as Bytes from "./bytes.ts";
import { InvalidKeyError, SignatureError } from "./errors.ts";
import type { Signature } from "./Signature.ts";

export { InvalidKeyError as InvalidKey } from "./errors.ts";

/**
 * The order of the curve: every private key, and both halves of a signature, are below it.
 * Written here: a program that reads a signature, and recovers nothing, ships no curve.
 */
export const order = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

// 32 bytes of hex, with `0x` in front or not: a wallet exports a key without it
const KEY_REGEXP = /^(?:0x)?([0-9a-fA-F]{64})$/;

/** A private key that is one: 32 bytes, above zero and below the curve's order. */
const checked = (key: Uint8Array): Result.Result<Uint8Array, InvalidKeyError> =>
  secp256k1.utils.isValidSecretKey(key) ? Result.succeed(key) : Result.fail(new InvalidKeyError());

/** Hex of exactly `size` bytes as bytes. `name` says what it is when it is not. */
const sized = (name: string, hex: Hex.Hex, size: number): Result.Result<Uint8Array, Hex.Error> =>
  Result.fromNullishOr(
    Bytes.sized(hex, size),
    () =>
      new Hex.Error({
        reason: { _tag: Hex.isHex(hex) ? "Length" : "Characters" },
        value: hex,
        message: `Expected ${name}: ${size} bytes of 0x-prefixed hex, got ${typed(hex)}`,
      }),
  );

/** The address of an uncompressed public key: that of its two coordinates, after the byte `04`. */
const ofPublicKey = (publicKey: Uint8Array): Address.Address => addressOf(publicKey.subarray(1));

/**
 * The bytes of a private key written as 32 bytes of hex, with the `0x` prefix
 * or without it. Whatever it is given, what it fails with never quotes it.
 */
export const privateKey = (hex: string): Result.Result<Uint8Array, InvalidKeyError> => {
  const digits = KEY_REGEXP.exec(hex)?.[1];
  return digits === undefined
    ? Result.fail(new InvalidKeyError())
    : checked(Bytes.fromDigits(digits));
};

/** The public key of a private key: 65 bytes, uncompressed. */
export const publicKey = (key: Uint8Array): Result.Result<Hex.Hex, InvalidKeyError> =>
  Result.map(checked(key), (key) => Hex.fromBytes(secp256k1.getPublicKey(key, false)));

/** The address of a public key, which is taken uncompressed: `04`, then its two coordinates. */
export const address = (publicKey: Hex.Hex): Result.Result<Address.Address, Hex.Error> =>
  Result.map(
    Result.filterOrFail(
      sized("an uncompressed public key", publicKey, 65),
      (bytes) => bytes[0] === 4,
      () =>
        new Hex.Error({
          reason: { _tag: "Characters" },
          value: publicKey,
          message: `Expected an uncompressed public key, which starts with 04, got ${publicKey}`,
        }),
    ),
    ofPublicKey,
  );

/**
 * Signs a 32-byte digest. The signature is canonical: its `s` is in the lower
 * half of the order, and its nonce is the deterministic one of RFC 6979. The
 * same key and digest always give the same signature.
 */
export const sign = (
  digest: Hash.Hash,
  key: Uint8Array,
): Result.Result<Signature, InvalidKeyError | Hex.Error> =>
  Result.gen(function* () {
    const message = yield* sized("a digest", digest, 32);
    const secret = yield* checked(key);
    const signed = secp256k1.sign(message, secret, {
      prehash: false,
      lowS: true,
      format: "recovered",
    });
    const { r, s, recovery } = secp256k1.Signature.fromBytes(signed, "recovered");
    return { r, s, yParity: recovery === 1 ? 1 : 0 };
  });

/** The public key that gave `signature` for `digest`: 65 bytes, uncompressed. */
export const recoverPublicKey = (
  digest: Hash.Hash,
  signature: Signature,
): Result.Result<Uint8Array, SignatureError | Hex.Error> =>
  Result.flatMap(sized("a digest", digest, 32), (message) =>
    Result.try({
      try: () =>
        new secp256k1.Signature(signature.r, signature.s, signature.yParity)
          .recoverPublicKey(message)
          .toBytes(false),
      // the curve refuses an `r` or an `s` out of its range, and an `r` no point of it has
      catch: () =>
        new SignatureError({
          reason: { _tag: "NoSigner" },
          message: "No key gave this signature for this digest",
        }),
    }),
  );

/** The address whose key gave `signature` for `digest`. */
export const recover = (
  digest: Hash.Hash,
  signature: Signature,
): Result.Result<Address.Address, SignatureError | Hex.Error> =>
  Result.map(recoverPublicKey(digest, signature), ofPublicKey);
