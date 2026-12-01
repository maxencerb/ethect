import { Data } from "effect";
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
  /** What the wallet answered, when it answered. */
  readonly cause?: RpcError;
}> {}

/** The user refused what the wallet asked: to connect, to sign, to switch chain. */
export class Rejected extends Data.TaggedError("Rejected")<{
  readonly message: string;
}> {}
