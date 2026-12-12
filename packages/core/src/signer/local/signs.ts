/**
 * The `Signer` of an account that signs here: its one account, and its signatures of messages
 * and typed data. `Signing.privateKey`, `Signing.fromSign` and `Signing.make` provide it alone.
 * `Signer.privateKey`, `Signer.fromSign` and `Signer.make` provide it with the `Sender` of
 * `local.ts`, built from the same signatures.
 */
import { Effect, type Result } from "effect";
import * as Message from "../../crypto/Message.ts";
import { toHex } from "../../crypto/signature/hex.ts";
import { recoverable } from "../../crypto/signature/recoverable.ts";
import type { Signature } from "../../crypto/Signature.ts";
import * as TypedData from "../../crypto/TypedData.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { SignerError, type SignerRejected } from "../errors.ts";
import type { Signer, TypedData as Typed } from "../service.ts";
import type { Unsigned } from "./account.ts";

/**
 * How a local signer gets the signatures of messages and typed data. Each function is given
 * what is signed and the digest the service hashed from it, once, and gives the signature
 * that goes out. Whether that signature is checked is decided by who builds them, where it
 * can be read:
 *
 * - `make` and `fromSign` ask something else for it, an account or a KMS, and check what
 *   comes back with {@link recovered}.
 * - `privateKey` signs with the key its address was derived from: the signature is the
 *   account's because the key is, and is not recovered.
 */
export interface Messages {
  readonly address: Address.Address;
  readonly message: (
    message: Hex.Hex,
    digest: Hash.Hash,
  ) => Effect.Effect<Signature, SignerRejected | SignerError>;
  readonly typedData: (
    data: Typed,
    digest: Hash.Hash,
  ) => Effect.Effect<Signature, SignerRejected | SignerError>;
}

/** The signatures of a local signer that also sends: those of transactions too. */
export interface Signatures extends Messages {
  readonly transaction: (
    transaction: Unsigned,
    digest: Hash.Hash,
  ) => Effect.Effect<Signature, SignerRejected | SignerError>;
}

export const failed = (reason: SignerError["reason"], message: string) =>
  new SignerError({ reason, message });

/** What cannot be hashed or serialised, as the signer's failure: nothing was asked of the account. */
export const hashed = <A>(result: Result.Result<A, { readonly message: string }>) =>
  Effect.mapError(Effect.fromResult(result), (error) => failed("Unknown", error.message));

/** Whether the signer holds the account it is asked to sign as: the one of its address. */
export const holds = (address: Address.Address) => (asked: Address.Address) =>
  asked === address
    ? Effect.void
    : Effect.fail(
        failed("Unauthorized", `The signer holds ${address}: it cannot sign as ${asked}`),
      );

/**
 * What something else signed for `address`, as its signature of `digest`: 65
 * bytes or 64, it has to recover `address`. A wrong key fails here, before a
 * node sees it.
 */
export const recovered = (
  address: Address.Address,
  signature: Hex.Hex,
  digest: Hash.Hash,
): Effect.Effect<Signature, SignerError> =>
  Effect.mapError(Effect.fromResult(recoverable(signature, digest, address)), (error) =>
    failed("InvalidKey", error.message),
  );

/** The `Signer` of an account that signs with `signatures`. */
export const signer = (signatures: Messages): Signer["Service"] => {
  const { address } = signatures;
  const held = holds(address);
  return {
    accounts: Effect.succeed([address]),
    signMessage: (asked, message) =>
      Effect.gen(function* () {
        yield* held(asked);
        const digest = yield* hashed(Message.digest({ raw: message }));
        return toHex(yield* signatures.message(message, digest));
      }),
    signTypedData: (asked, data) =>
      Effect.gen(function* () {
        yield* held(asked);
        const digest = yield* hashed(TypedData.digest(data));
        return toHex(yield* signatures.typedData(data, digest));
      }),
  };
};
