import { Effect, type Layer, Predicate, Redacted, Result } from "effect";
import * as Secp256k1 from "../../crypto/Secp256k1.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { SignerError } from "../errors.ts";
import { type Authorizer, type Sender, type Signer, three } from "../service.ts";
import { authorizing } from "./local.ts";
import type { LocalOptions } from "./nonces.ts";
import type { Authorizations, Signatures } from "./signs.ts";

/** What a value that is no key fails with. Its message is always the same: it quotes nothing. */
const invalid = () =>
  new SignerError({ reason: "InvalidKey", message: new Secp256k1.InvalidKey().message });

/**
 * The one place the key is read. Its bytes are made from the `Redacted` for
 * the time of `use`, then wiped: nothing keeps the key out of its wrapper.
 */
const withKey = <A>(
  key: Redacted.Redacted<string>,
  use: (bytes: Uint8Array) => Result.Result<A, unknown>,
): Result.Result<A, SignerError> =>
  Result.try({ try: () => Redacted.value(key), catch: invalid }).pipe(
    // What is no text is no key, whatever its type says: reading it as one could throw.
    Result.flatMap((text): Result.Result<Uint8Array, unknown> =>
      Predicate.isString(text) ? Secp256k1.privateKey(text) : Result.fail(invalid()),
    ),
    Result.flatMap((bytes) => {
      const used = use(bytes);
      bytes.fill(0);
      return used;
    }),
    Result.mapError(invalid),
  );

/**
 * The signatures of a key, with the address derived from it. A value that is not a key fails
 * with `SignerError` `"InvalidKey"`.
 *
 * The key the address was derived from signs each digest, and the curve gives the parity with
 * it: the signature is the account's, so it is not recovered, as an answer from elsewhere is
 * for `make` and `fromSign`. Recovery costs thrice a signing.
 */
export const signatures = (
  key: Redacted.Redacted<string>,
): Effect.Effect<Signatures & Authorizations, SignerError> =>
  Effect.map(
    Effect.fromResult(
      withKey(key, (bytes) => Result.flatMap(Secp256k1.publicKey(bytes), Secp256k1.address)),
    ),
    (address) => {
      const signed = (_: unknown, digest: Hash.Hash) =>
        Effect.fromResult(withKey(key, (bytes) => Secp256k1.sign(digest, bytes)));
      return {
        address,
        transaction: signed,
        message: signed,
        typedData: signed,
        authorization: signed,
      };
    },
  );

/**
 * Layer: a local key. Always a `Redacted`: a plain string does not compile, and the key is never
 * written anywhere. A value that is not a key fails the layer with `SignerError` `"InvalidKey"`. It
 * uses the `Transport` of whoever calls it: one key works on several chains.
 */
export const privateKey = (
  key: Redacted.Redacted<string>,
  options?: LocalOptions,
): Layer.Layer<Signer | Sender | Authorizer, SignerError> =>
  three(Effect.map(signatures(key), (signatures) => authorizing(signatures, options)));
