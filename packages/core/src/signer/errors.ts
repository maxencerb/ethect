import { Data, Schema } from "effect";
import type { CodecError } from "../errors/CodecError.ts";
import type { RpcError } from "../errors/RpcError.ts";

/** A signer that cannot do what was asked of it, for a reason that is not the user's refusal. */
export class SignerError extends Data.TaggedError("SignerError")<{
  readonly reason:
    | "Unauthorized"
    | "ChainMismatch"
    | "UnknownChain"
    | "Disconnected"
    | "InvalidKey"
    | "UnknownBatch"
    | "Unknown";
  readonly message: string;
  /**
   * What the wallet answered, when it answered: its refusal, or an answer that
   * cannot be read, which the `CodecError` holds as its `value`.
   */
  readonly cause?: RpcError | CodecError;
}> {}

/**
 * The user refused what the wallet asked: to connect, to sign, to switch chain. Exported as
 * `Signer.Rejected`. The class is its Schema.
 */
export class SignerRejected extends Schema.TaggedError<SignerRejected>()("SignerRejected", {
  message: Schema.String,
}) {
  /** Checks nothing: with fields of their types, `new` never throws. */
  constructor(fields: { readonly message: string }, options?: Schema.MakeOptions) {
    super(fields, { ...options, disableChecks: true });
  }
}
