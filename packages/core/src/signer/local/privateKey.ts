import { Effect, type Layer, Predicate, Redacted, Result } from "effect";
import * as Secp256k1 from "../../crypto/Secp256k1.ts";
import { variable } from "../../internal/variable.ts";
import { SignerError } from "../errors.ts";
import type { Authorizer, Digests, Sender, Signer } from "../service.ts";
import { type OfDigests, ofDigests, sending } from "./digests.ts";
import type { LocalOptions } from "./nonces.ts";

/** What a value that is no key fails with. Its message is always the same: it quotes nothing. */
const invalid = () =>
  new SignerError({ reason: { _tag: "InvalidKey" }, message: new Secp256k1.InvalidKey().message });

/** A key that is nowhere to be found. */
const missing = (variable: string, wrong: string) =>
  new SignerError({
    reason: { _tag: "MissingKey", variable },
    message: `There is no private key: the variable ${variable} ${wrong}`,
  });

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
 * with `SignerError` `InvalidKey`.
 *
 * The key the address was derived from signs each digest, and the curve gives the parity with
 * it: the signature is the account's, so it is not recovered, as an answer from elsewhere is
 * for `make` and `fromSign`. Recovery costs thrice a signing.
 */
export const signatures = (key: Redacted.Redacted<string>): Effect.Effect<OfDigests, SignerError> =>
  Effect.map(
    Effect.fromResult(
      withKey(key, (bytes) => Result.flatMap(Secp256k1.publicKey(bytes), Secp256k1.address)),
    ),
    (address) =>
      ofDigests(address, (digest) =>
        Effect.fromResult(withKey(key, (bytes) => Secp256k1.sign(digest, bytes))),
      ),
  );

/**
 * {@link signatures} of the key in a variable of the environment. What it fails with names the
 * variable, and never what is in it.
 */
export const signaturesFromEnv = (name: string): Effect.Effect<OfDigests, SignerError> =>
  Effect.matchEffect(variable(name), {
    onFailure: () => Effect.fail(missing(name, "cannot be read")),
    onSuccess: (key) =>
      key === undefined
        ? Effect.fail(missing(name, "is not set, or is empty"))
        : Effect.mapError(
            signatures(key),
            ({ message, reason }) =>
              new SignerError({
                reason,
                message: `The variable ${name} holds no private key: ${message}`,
              }),
          ),
  });

/**
 * Layer: a local key. Always a `Redacted`: a plain string does not compile, and the key is never
 * written anywhere. A value that is not a key fails the layer with `SignerError` `InvalidKey`. It
 * uses the `Transport` of whoever calls it: one key works on several chains.
 *
 * It sends one transaction at a time, also with `concurrency: 20`: the next one waits until the node
 * took the one before it. `Signer.Nonces.pipelined`, given as `nonces`, sends several at once.
 */
export const privateKey = (
  key: Redacted.Redacted<string>,
  options?: LocalOptions,
): Layer.Layer<Signer | Sender | Authorizer | Digests, SignerError> =>
  sending(signatures(key), options);

/**
 * Layer: {@link privateKey}, with the key in a variable of the environment:
 * `Signer.privateKeyFromEnv("PRIVATE_KEY")`.
 *
 * The variable is read through Effect's `Config` when the layer is built, so a `ConfigProvider` of
 * the program answers too. One that is not set fails the layer with `SignerError` `MissingKey`, and
 * one that holds no key with `InvalidKey`. Both name the variable, and never what is in it.
 */
export const privateKeyFromEnv = (
  name: string,
  options?: LocalOptions,
): Layer.Layer<Signer | Sender | Authorizer | Digests, SignerError> =>
  sending(signaturesFromEnv(name), options);
