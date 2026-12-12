/**
 * A value that is not what its Solidity type allows, or bytes that are not the
 * ABI encoding of it: an amount out of range, data cut short, a signature that
 * does not parse.
 */
import { Data } from "effect";

/**
 * An ABI failure. `message` says which value or which bytes, and why. It is no
 * Schema, so that a program that only encodes ships none: `Err.schema(AbiError)`
 * is its Schema.
 */
export class AbiError extends Data.TaggedError("AbiError")<{ readonly message: string }> {}
