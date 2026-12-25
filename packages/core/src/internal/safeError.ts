/**
 * The errors of a Safe account and of the queue its transactions wait in, exported by
 * `@ethect/core/safe` as `Safe.Error` and `SafeQueue.Error`. They are declared here, out of
 * `safe/`, so that `Err.schema` knows them with nothing of the Safe in the main entry point.
 */
import { Data, type DateTime } from "effect";
import type { CodecError } from "../errors/CodecError.ts";

/**
 * A Safe cannot do what was asked, or what was given is not what it says. Nothing was sent.
 *
 * - `NotASafe`: no Safe at the address, or one older than 1.3.0.
 * - `NotAnOwner`: no account of the signer owns the Safe.
 * - `Contract`: the owner is a contract, and this version of the Safe takes no signature it gives
 *   out of the chain. It approves with `approveHash`.
 * - `Mismatch`: what is said of the transaction is not what its fields say: another hash, other
 *   calls. Nothing was signed.
 * - `Signature`: a signature is not of the owner it is said to be of.
 * - `NotEnough`: owners still have to sign.
 * - `Nonce`: the nonce is used, or one before it is still waiting.
 * - `Refund`: the Safe would also pay whoever executes it, and nobody said that this is expected.
 *   Nothing was signed.
 * - `NoMultiSend`: several calls run by a contract of Safe that the chain does not have.
 * - `Setup`: owners given twice, a threshold they cannot reach.
 * - `Unreadable`: a text that is no Safe transaction, a field that none can have, a pending that
 *   is not of a Safe.
 *
 * It is no Schema: `Err.schema(Safe.Error)` is its Schema. `new` checks nothing, and never throws.
 */
export class SafeError extends Data.TaggedError("SafeError")<{
  readonly reason:
    | { readonly _tag: "NotASafe" }
    | { readonly _tag: "NotAnOwner" }
    | { readonly _tag: "Contract" }
    | { readonly _tag: "Mismatch" }
    | { readonly _tag: "Signature" }
    | { readonly _tag: "NotEnough" }
    | { readonly _tag: "Nonce" }
    | { readonly _tag: "Refund" }
    | { readonly _tag: "NoMultiSend" }
    | { readonly _tag: "Setup" }
    | { readonly _tag: "Unreadable" };
  readonly message: string;
}> {}

/**
 * The queue did not do what it was asked.
 *
 * - `Unauthorized`: it wants an API key, or refuses the one it was given.
 * - `RateLimited`: too many requests, after the waits it asked for. Its `retryAt` is when it takes
 *   some again.
 * - `NotFound`: it has no transaction of this hash. From `Safe.get`: and the Safe did not execute it.
 * - `LogsMissing`: from `Safe.get`. It has no transaction of this hash, and nobody can say whether the
 *   Safe executed it: the node does not have the logs of `executions` of those that it did.
 * - `Refused`: it takes no such transaction or signature. Its own words are in the message.
 * - `Unavailable`: no answer, or a chain it does not serve.
 * - `Unreadable`: the answer has another shape. The `CodecError` holds it, as its `value`.
 *
 * It is no Schema: `Err.schema(SafeQueue.Error)` is its Schema. `new` checks nothing, and never
 * throws. The API key and a secret URL are in none.
 */
export class SafeQueueError extends Data.TaggedError("SafeQueueError")<{
  readonly reason:
    | { readonly _tag: "Unauthorized" }
    | {
        readonly _tag: "RateLimited";
        /** When it takes some again, if it said so. */
        readonly retryAt?: DateTime.Utc;
      }
    | { readonly _tag: "NotFound" }
    | {
        readonly _tag: "LogsMissing";
        /** How many executions of the Safe the node has no log of. */
        readonly executions: number;
      }
    | { readonly _tag: "Refused" }
    | { readonly _tag: "Unavailable" }
    | { readonly _tag: "Unreadable" };
  readonly message: string;
  /**
   * It was given a transaction and may have it: its answer was lost, or it cannot be asked for it.
   * Without this, a failure of `put` says that it does not have it.
   */
  readonly mayHaveIt?: boolean;
  readonly cause?: CodecError;
}> {}
