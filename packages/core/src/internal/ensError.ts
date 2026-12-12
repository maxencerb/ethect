/**
 * The error of ENS, exported by `@ethect/core/ens` as `Ens.Error`. It is declared here, out of
 * `ens/`, so that `Err.schema` knows it with nothing of the names in the main entry point.
 */
import { Data } from "effect";

/**
 * A name that cannot be asked about, a resolver that misbehaves, or a gateway
 * that fails. A name that has no answer is none of these: it is `Option.none`.
 * It is no Schema: `Err.schema(EnsError)` is its Schema. `new` checks nothing,
 * and never throws.
 */
export class EnsError extends Data.TaggedError("EnsError")<{
  readonly reason: "InvalidName" | "Gateway" | "Resolver";
  readonly message: string;
}> {}
