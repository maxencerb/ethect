import { Data } from "effect";
import type { CodecError } from "../errors/CodecError.ts";
import type { RpcError } from "../errors/RpcError.ts";

/**
 * A signer that cannot do what was asked of it, for a reason that is not the user's refusal.
 * Exported as `Signer.Error`. It is no Schema, so that a program that only signs ships none:
 * `Err.schema(Signer.Error)` is its Schema, which writes a `cause` as its own class.
 */
export class SignerError extends Data.TaggedError("SignerError")<{
  readonly reason:
    | "Unauthorized"
    | "ChainMismatch"
    | "UnknownChain"
    | "Disconnected"
    | "InvalidKey"
    | "UnknownBatch"
    | "Unknown"
    | "MissingNonce"
    | "ReplacementUnderpriced";
  readonly message: string;
  /** With `"MissingNonce"`: the nonce nothing was sent at, which every later one waits for. */
  readonly nonce?: number;
  /**
   * What the wallet answered, when it answered: its refusal, or an answer that
   * cannot be read, which the `CodecError` holds as its `value`.
   */
  readonly cause?: RpcError | CodecError;
}> {}

/**
 * The user refused what the wallet asked: to connect, to sign, to switch chain. Exported as
 * `Signer.Rejected`. `Err.schema(Signer.Rejected)` is its Schema.
 */
export class SignerRejected extends Data.TaggedError("SignerRejected")<{
  readonly message: string;
}> {}
