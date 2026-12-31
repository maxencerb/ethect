import { type Cause, Data } from "effect";
import type { CodecError } from "../errors/CodecError.ts";
import type { RpcError } from "../errors/RpcError.ts";
import type { SafeQueueError } from "../internal/safeError.ts";

/**
 * Error: a signer that cannot do what was asked of it, for a reason that is not the user's refusal.
 * `reason` is what to act on, and `message` says it for a log.
 *
 * ```ts
 * Effect.catchReasons("SignerError", {
 *   InsufficientFunds: () => Effect.succeed("Not enough ETH for this and its network fee"),
 *   RequestPending: () => Effect.succeed("Your wallet is already asking you something: open it"),
 * })
 * ```
 *
 * Exported as `Signer.Error`. It is no Schema, so that a program that only signs ships none:
 * `Err.schema(Signer.Error)` is its Schema, which writes a `cause` as its own class.
 */
export class SignerError extends Data.TaggedError("SignerError")<{
  /**
   * Why. The reasons of a refused transaction are the same for a wallet and for a key, and are
   * here: a send never fails with the `RpcError` of the same name.
   *
   * - `Unauthorized`: the signer does not hold the account, or the wallet does not let the app
   *   use it
   * - `ChainMismatch`: the calls are for another chain than the one the signer is on
   * - `UnknownChain`: the wallet does not know the chain
   * - `Disconnected`: no wallet is connected, or the wallet is not connected to its chain
   * - `InvalidKey`: the key is not one, or it signed for another account
   * - `MissingKey`: the `Config` that has to give the key found none. Its `variable` is the name of
   *   what is not set, or cannot be read
   * - `UnknownBatch`: the wallet does not know the batch it is asked about
   * - `Unknown`: anything else. `message` holds the words of the wallet
   * - `MissingNonce`: with a key, nothing is at a nonce below the next one, and all that is sent
   *   above it waits. Its `nonce` is that one
   * - `InsufficientFunds`: the account cannot pay the value and the gas
   * - `FeeTooLow`: the fee is below what the network takes
   * - `GasPriceTooHigh`: a unit of gas costs more than the `maxGasPrice` of the send, or the fee
   *   that was set is above it. Nothing was signed. Its `gasPrice` and its `maxGasPrice` are in wei
   * - `FeeTooHigh`: the send takes more in fees than its `maxFee`, whatever cap is given to it.
   *   Nothing was signed. Its `fee` is the least that would do now, in wei. It counts what was paid
   *   already when a part of the calls was sent: that is the `cause` of a `Tx.Partial`
   * - `GasTooLow`: the gas limit is below what the transaction costs before it runs
   * - `AlreadyKnown`: the network has this very transaction. With a key this is a success
   * - `ReplacementUnderpriced`: a transaction waits at that nonce, and this one does not pay
   *   enough more to take its place
   * - `RequestPending`: the wallet is already asking its user something
   * - `Unsupported`: the wallet does not have the method, or not for this
   * - `TimedOut`: the `timeout` of a send was over before anything left or any wallet was asked.
   *   Nothing was sent. Of a signature or of `Siwe.signIn`: nobody signed in time
   */
  readonly reason:
    | { readonly _tag: "Unauthorized" }
    | { readonly _tag: "ChainMismatch" }
    | { readonly _tag: "UnknownChain" }
    | { readonly _tag: "Disconnected" }
    | { readonly _tag: "InvalidKey" }
    | { readonly _tag: "MissingKey"; readonly variable: string }
    | { readonly _tag: "UnknownBatch" }
    | { readonly _tag: "Unknown" }
    | { readonly _tag: "MissingNonce"; readonly nonce: number }
    | { readonly _tag: "InsufficientFunds" }
    | { readonly _tag: "FeeTooLow" }
    | {
        readonly _tag: "GasPriceTooHigh";
        readonly gasPrice: bigint;
        readonly maxGasPrice: bigint;
      }
    | { readonly _tag: "FeeTooHigh"; readonly fee: bigint; readonly maxFee: bigint }
    | { readonly _tag: "GasTooLow" }
    | { readonly _tag: "AlreadyKnown" }
    | { readonly _tag: "ReplacementUnderpriced" }
    | { readonly _tag: "RequestPending" }
    | { readonly _tag: "Unsupported" }
    | { readonly _tag: "TimedOut" };
  readonly message: string;
  /**
   * What the wallet or the node answered, when it answered: its refusal, or an answer that
   * cannot be read, which the `CodecError` holds as its `value`. For a Safe,
   * why the queue of its transactions failed. For an `onSigned` that failed after others of a list
   * went out, what it failed with is the `cause` of an `UnknownError`.
   */
  readonly cause?: RpcError | CodecError | SafeQueueError | Cause.UnknownError;
}> {}

/** A failure of a signer that only its message tells apart. */
export const unknown = (message: string): SignerError =>
  new SignerError({ reason: { _tag: "Unknown" }, message });

/**
 * Error: the user refused what the wallet asked: to connect, to sign, to change chain. Exported as
 * `Signer.Rejected`. `Err.schema(Signer.Rejected)` is its Schema.
 */
export class SignerRejected extends Data.TaggedError("SignerRejected")<{
  /**
   * The chain the user refused to go to, or to add: that is what they were asked, and nothing was
   * signed. Left out when they refused anything else.
   *
   * A signer asks a wallet to change chain by itself, before what it has to sign. The user may
   * have seen that window alone, and not the one of the payment.
   */
  readonly chainId?: number;
  readonly message: string;
}> {}
