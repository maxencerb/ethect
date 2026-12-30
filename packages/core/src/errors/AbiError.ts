/**
 * A value that is not what its Solidity type allows, or bytes that are not the
 * ABI encoding of it: an amount out of range, data cut short, a signature that
 * does not parse.
 */
import { Data } from "effect";

/**
 * An ABI failure. `reason` is what a program matches on, with `Effect.catchReason`. It is no
 * Schema, so that a program that only encodes ships none: `Err.schema(AbiError)`
 * is its Schema.
 */
export class AbiError extends Data.TaggedError("AbiError")<{
  /**
   * - `OutOfRange`: a number that its type does not hold, such as 256 for a `uint8`
   * - `InvalidValue`: any other value that is not one of its type: of another kind, of another
   *   length, with a field missing, or refused by a type of your own when it is encoded
   * - `InvalidData`: bytes that are not the encoding of the types: cut short, or changed. So is a
   *   value read from them that a type refuses, one of your own for example
   * - `NoData`: a call that gave no bytes back: there may be no contract at the address.
   *   `Abi.decode` knows of no call: `0x` given to it is `InvalidData`
   * - `InvalidDefinition`: a type, a signature or an item of a JSON ABI that is not one of Solidity
   * - `NotFound`: a field, a function or an operation that is none of those there are
   */
  readonly reason:
    | { readonly _tag: "OutOfRange" }
    | { readonly _tag: "InvalidValue" }
    | { readonly _tag: "InvalidData" }
    | { readonly _tag: "NoData" }
    | { readonly _tag: "InvalidDefinition" }
    | { readonly _tag: "NotFound" };
  /** Which value or which bytes, and why. */
  readonly message: string;
}> {}
