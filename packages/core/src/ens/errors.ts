import { Schema } from "effect";

/**
 * A name that cannot be asked about, a resolver that misbehaves, or a gateway
 * that fails. A name that has no answer is none of these: it is `Option.none`.
 * The class is its Schema.
 */
export class EnsError extends Schema.TaggedError<EnsError>()("EnsError", {
  reason: Schema.Literals(["InvalidName", "Gateway", "Resolver"]),
  message: Schema.String,
}) {
  /** Checks nothing: with fields of their types, `new` never throws. */
  constructor(
    fields: { readonly reason: "InvalidName" | "Gateway" | "Resolver"; readonly message: string },
    options?: Schema.MakeOptions,
  ) {
    super(fields, { ...options, disableChecks: true });
  }
}

/** A name ENSIP-15 refuses. */
export const invalidName = (message: string): EnsError =>
  new EnsError({ reason: "InvalidName", message });

/** A server an offchain lookup named did not give an answer. */
export const gateway = (message: string): EnsError => new EnsError({ reason: "Gateway", message });

/**
 * A resolver that reverted, answered what does not decode, or asked for what it
 * may not. And a question no resolver can be asked: a chain id that is none.
 */
export const resolver = (message: string): EnsError =>
  new EnsError({ reason: "Resolver", message });
