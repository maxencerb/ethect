import { Schema } from "effect";
import { CodecError } from "../errors/CodecError.ts";
import { RpcError } from "../errors/RpcError.ts";

/**
 * A signer that cannot do what was asked of it, for a reason that is not the user's refusal.
 * Exported as `Signer.Error`. The class is its Schema: a `cause` is written as its own class.
 */
export class SignerError extends Schema.TaggedError<SignerError>()("SignerError", {
  reason: Schema.Literals([
    "Unauthorized",
    "ChainMismatch",
    "UnknownChain",
    "Disconnected",
    "InvalidKey",
    "UnknownBatch",
    "Unknown",
  ]),
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Union([RpcError, CodecError])),
}) {
  /**
   * What the wallet answered, when it answered: its refusal, or an answer that
   * cannot be read, which the `CodecError` holds as its `value`.
   */
  declare readonly cause?: RpcError | CodecError;

  /** Checks nothing: with fields of their types, `new` never throws. */
  constructor(
    fields: {
      readonly reason:
        | "Unauthorized"
        | "ChainMismatch"
        | "UnknownChain"
        | "Disconnected"
        | "InvalidKey"
        | "UnknownBatch"
        | "Unknown";
      readonly message: string;
      readonly cause?: RpcError | CodecError;
    },
    options?: Schema.MakeOptions,
  ) {
    super(fields, { ...options, disableChecks: true });
  }
}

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
