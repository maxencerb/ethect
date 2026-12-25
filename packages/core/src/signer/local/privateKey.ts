import { type Config, Effect, type Layer, Predicate, Redacted, Result } from "effect";
import * as Secp256k1 from "../../crypto/Secp256k1.ts";
import { configured, missed, placed, type Unread } from "../../internal/configured.ts";
import { SignerError } from "../errors.ts";
import type { Authorizer, Digests, Sender, Signer } from "../service.ts";
import { type OfDigests, ofDigests, sending } from "./digests.ts";
import type { LocalOptions } from "./nonces.ts";

/** What a value that is no key fails with. It quotes nothing: it says where the value was read. */
const invalid = (names?: ReadonlyArray<string>) => {
  const { message } = new Secp256k1.InvalidKey();
  return new SignerError({
    reason: { _tag: "InvalidKey" },
    message:
      names === undefined ? message : `There is no private key in ${placed(names)}: ${message}`,
  });
};

/** A `Config` that gave no key. One that is set, and that it did not take, is a key that is none. */
const unread = (config: Unread) => {
  if (config.wrong === "refused") return invalid(config.names);
  const [variable = ""] = config.names;
  return new SignerError({
    reason: config.wrong === "threw" ? { _tag: "InvalidKey" } : { _tag: "MissingKey", variable },
    message: `There is no private key: ${missed(config)}`,
  });
};

/**
 * The one place the key is read. Its bytes are made from the `Redacted` for
 * the time of `use`, then wiped: nothing keeps the key out of its wrapper.
 */
const withKey = <A>(
  key: Redacted.Redacted<string>,
  use: (bytes: Uint8Array) => Result.Result<A, unknown>,
): Result.Result<A, SignerError> =>
  Result.try({ try: () => Redacted.value(key), catch: () => invalid() }).pipe(
    // What is no text is no key, whatever its type says: reading it as one could throw.
    Result.flatMap((text): Result.Result<Uint8Array, unknown> =>
      Predicate.isString(text) ? Secp256k1.privateKey(text) : Result.fail(invalid()),
    ),
    Result.flatMap((bytes) => {
      const used = use(bytes);
      bytes.fill(0);
      return used;
    }),
    Result.mapError(() => invalid()),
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
 * {@link signatures} of the key that a `Config` says. What it fails with names the variable, and
 * never what is in it.
 */
export const signaturesConfig = (
  config: Config.Config<Redacted.Redacted<string>>,
): Effect.Effect<OfDigests, SignerError> =>
  Effect.matchEffect(configured(config), {
    onFailure: (config) => Effect.fail(unread(config)),
    onSuccess: ({ names, value }) => Effect.mapError(signatures(value), () => invalid(names)),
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
 * Layer: {@link privateKey}, with a key that a `Config` says:
 * `Signer.privateKeyConfig(Config.Redacted("PRIVATE_KEY"))`.
 *
 * It is read when the layer is built, from the environment or from the `ConfigProvider` of the
 * program. A variable that is not set fails the layer with `SignerError` `MissingKey`, and one that
 * holds no key with `InvalidKey`. The message names the variable, and never what is in it.
 */
export const privateKeyConfig = (
  config: Config.Config<Redacted.Redacted<string>>,
  options?: LocalOptions,
): Layer.Layer<Signer | Sender | Authorizer | Digests, SignerError> =>
  sending(signaturesConfig(config), options);
