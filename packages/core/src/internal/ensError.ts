/**
 * The error of ENS, exported by `@ethect/core/ens` as `Ens.Error`. It is declared here, out of
 * `ens/`, so that `Err.schema` knows it with nothing of the names in the main entry point.
 */
import { Data } from "effect";

/**
 * A name that cannot be asked about, a resolver that misbehaves, or a gateway
 * that fails. A name that has no answer is none of these: it is `Option.none`.
 *
 * - `InvalidName`: it is no name, by the rules of ENS (ENSIP-15). Nothing was asked.
 * - `Gateway`: a server that the resolver sent the question to gave no answer.
 * - `Resolver`: the resolver reverted, or answered what cannot be read.
 *
 * It is no Schema: `Err.schema(EnsError)` is its Schema. `new` checks nothing,
 * and never throws.
 */
export class EnsError extends Data.TaggedError("EnsError")<{
  readonly reason:
    | { readonly _tag: "InvalidName" }
    | { readonly _tag: "Gateway" }
    | { readonly _tag: "Resolver" };
  readonly message: string;
}> {}
