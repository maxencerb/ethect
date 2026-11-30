import { Data } from "effect";

/**
 * A name that cannot be asked about, a resolver that misbehaves, or a gateway
 * that fails. A name that has no answer is none of these: it is `Option.none`.
 */
export class EnsError extends Data.TaggedError("EnsError")<{
  readonly reason: "InvalidName" | "Gateway" | "Resolver";
  readonly message: string;
}> {}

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
