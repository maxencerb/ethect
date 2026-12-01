/**
 * What the signing primitives fail with. Each module exports its own under a
 * short name: `Secp256k1.InvalidKey`, `Signature.Error`, `Transaction.Error`,
 * `TypedData.Error`.
 */
import { Data } from "effect";

/**
 * A value that is not a private key. It holds nothing and its message is
 * always the same, so a key, or what was taken for one, cannot be written
 * through it.
 */
export class InvalidKeyError extends Data.TaggedError("InvalidKeyError") {
  override get message(): string {
    return "Expected a private key: 32 bytes of hex, with or without the 0x prefix, above zero and below the order of secp256k1";
  }
}

/**
 * What recovering a signer fails with: bytes that are no signature, a
 * signature that no key gave for the digest, or a message or typed data that
 * cannot be hashed. `message` says which.
 */
export class SignatureError extends Data.TaggedError("SignatureError")<{
  readonly message: string;
}> {}

/** A transaction that cannot be serialised. */
export class TransactionError extends Data.TaggedError("TransactionError")<{
  /**
   * - `"UnsupportedType"`: a type this library does not serialise
   * - `"InvalidField"`: a field its type does not have, lacks, or cannot hold
   */
  readonly reason: "UnsupportedType" | "InvalidField";
  /** Names the type or the field. */
  readonly message: string;
}> {}

/** Typed data that cannot be hashed. `message` names the type or the field. */
export class TypedDataError extends Data.TaggedError("TypedDataError")<{
  readonly message: string;
}> {}
