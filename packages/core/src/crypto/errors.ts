/**
 * What the signing primitives fail with. Each module exports its own under a
 * short name: `Secp256k1.InvalidKey`, `Signature.Error`, `Transaction.Error`,
 * `TypedData.Error`, `Rlp.Error`.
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
 * cannot be hashed.
 */
export class SignatureError extends Data.TaggedError("SignatureError")<{
  /**
   * - `InvalidSignature`: bytes that are no signature, or whose numbers no chain takes
   * - `MissingParity`: `r` and `s` alone, 64 bytes, which two accounts can have signed
   * - `NoSigner`: a signature that no key gave for the digest, or not the key that was asked for
   * - `InvalidMessage`: a message, typed data or a digest that cannot be hashed or read
   */
  readonly reason:
    | { readonly _tag: "InvalidSignature" }
    | { readonly _tag: "MissingParity" }
    | { readonly _tag: "NoSigner" }
    | { readonly _tag: "InvalidMessage" };
  /** What is wrong with it. */
  readonly message: string;
}> {}

/** What RLP does not write, or bytes that are not the RLP of one item. */
export class RlpError extends Data.TaggedError("RlpError")<{
  /**
   * - `InvalidItem`: of encoding. What is neither a list nor hex of whole bytes
   * - `InvalidBytes`: of decoding. Bytes that are cut, that go on after the item, or that write it
   *   in another way than the one RLP has
   * - `TooDeep`: lists in lists, more than 64 deep
   */
  readonly reason:
    | { readonly _tag: "InvalidItem" }
    | { readonly _tag: "InvalidBytes" }
    | { readonly _tag: "TooDeep" };
  /** At which byte or which item, and why. */
  readonly message: string;
}> {}

/** A transaction that cannot be serialised, or bytes that are none. */
export class TransactionError extends Data.TaggedError("TransactionError")<{
  /**
   * - `UnsupportedType`: a type this library does not know
   * - `InvalidField`: a field its type does not have, lacks, or cannot hold
   * - `InvalidBytes`: bytes that are cut, or not written as a transaction is
   */
  readonly reason:
    | { readonly _tag: "UnsupportedType" }
    | { readonly _tag: "InvalidField" }
    | { readonly _tag: "InvalidBytes" };
  /** Names the type or the field. */
  readonly message: string;
}> {}

/** Typed data that cannot be hashed. */
export class TypedDataError extends Data.TaggedError("TypedDataError")<{
  /**
   * - `InvalidDefinition`: a struct that cannot be written, or that has a field of a type nothing
   *   declares
   * - `InvalidDomain`: a domain with a field that no domain has: it would not be signed
   * - `InvalidValue`: a value that is missing, or is none of its type
   */
  readonly reason:
    | { readonly _tag: "InvalidDefinition" }
    | { readonly _tag: "InvalidDomain" }
    | { readonly _tag: "InvalidValue" };
  /** Names the type or the field. */
  readonly message: string;
}> {}
