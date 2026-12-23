import type { Effect } from "effect";
import { Err } from "@ethect/core";
import { type swap, swapErrors } from "./swap.ts";

export type SwapFailure = Effect.Error<ReturnType<typeof swap>>;
type Reason = Extract<SwapFailure, { readonly _tag: "TxReverted" }>["reason"];

const tooLate = "The swap was not mined in time, and nothing was swapped. Try again.";

/** Why the contracts refused, as something the user can act on. */
const reverted = (reason: Reason): string => {
  switch (reason._tag) {
    case "ExecutionFailed":
      // The router ran its commands, and one of them failed with an error of its own.
      return reverted(Err.decode(swapErrors, reason.message));
    case "V3TooLittleReceived":
      return "The price moved more than your slippage allows. Try again, or allow more.";
    case "TransactionDeadlinePassed":
    case "SignatureExpired":
      return tooLate;
    case "AllowanceExpired":
    case "InsufficientAllowance":
    case "InvalidNonce":
      return "The permission given to the router was used or has expired. Try again.";
    case "RevertReason":
      // What a pool of Uniswap says when it was paid less than the swap takes.
      return reason.message === "IIA"
        ? "This token takes a fee on every transfer, and cannot be swapped here."
        : `The swap would fail: ${reason.message}.`;
    case "RevertUnknown":
      return "The swap would fail, and the contracts do not say why. Check your balance.";
    default:
      return `The swap would fail: ${reason.message}.`;
  }
};

/** What went wrong, in words for the page. */
export const messageOf = (failure: SwapFailure): string => {
  switch (failure._tag) {
    case "SignerRejected":
      return "You declined in your wallet. Nothing was sent.";
    case "SignerError":
      switch (failure.reason) {
        case "Disconnected":
          return "Connect a wallet first.";
        case "ChainMismatch":
        case "UnknownChain":
          return "Your wallet is on another network, and did not switch.";
        case "UnknownBatch":
          return "Your wallet no longer knows this swap. Look at its activity before trying again.";
        default:
          return `Your wallet answered: ${failure.message}`;
      }
    case "TxReverted":
      return reverted(failure.reason);
    case "SwapTooLate":
      return tooLate;
    case "TxDropped":
      return failure.replacedBy
        ? "You replaced this transaction in your wallet. Nothing was swapped."
        : "The network dropped this transaction. Nothing was swapped.";
    case "RpcError":
      return failure.reason._tag === "LimitExceeded"
        ? "The network is busy. Try again in a moment."
        : `The network refused: ${failure.message}`;
    case "TransportError":
      return "The network cannot be reached. Try again in a moment.";
    default:
      return failure.message;
  }
};
