import { EnsError } from "../internal/ensError.ts";

export { EnsError };

/** A name ENSIP-15 refuses. */
export const invalidName = (message: string): EnsError =>
  new EnsError({ reason: { _tag: "InvalidName" }, message });

/** A server an offchain lookup named did not give an answer. */
export const gateway = (message: string): EnsError =>
  new EnsError({ reason: { _tag: "Gateway" }, message });

/**
 * A resolver that reverted, answered what does not decode, or asked for what it
 * may not. And a question no resolver can be asked: a chain id that is none.
 */
export const resolver = (message: string): EnsError =>
  new EnsError({ reason: { _tag: "Resolver" }, message });
