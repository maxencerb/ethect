/**
 * A value that is not what its Solidity type allows, or bytes that are not the
 * ABI encoding of it: an amount out of range, data cut short, a signature that
 * does not parse.
 */
import { Schema } from "effect";

/** An ABI failure. `message` says which value or which bytes, and why. The class is its Schema. */
export class AbiError extends Schema.TaggedError<AbiError>()("AbiError", {
  message: Schema.String,
}) {
  /** Checks nothing: with fields of their types, `new` never throws. */
  constructor(fields: { readonly message: string }, options?: Schema.MakeOptions) {
    super(fields, { ...options, disableChecks: true });
  }
}
