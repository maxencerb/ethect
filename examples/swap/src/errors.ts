import type { Effect } from "effect";
import { type Call, Err } from "@ethect/core";
import { errors, isUnknown, type settle } from "./pending.ts";
import type { swap } from "./swap.ts";

type Swap = Effect.Error<ReturnType<typeof swap>>;
type Failure = Call.Error | Swap | Effect.Error<ReturnType<typeof settle>>;
type Reason = Extract<Swap, { readonly _tag: "TxReverted" }>["reason"];

const TOO_LATE = "The swap was not mined in time, and nothing was swapped. Try again";

/** Why the contracts refused, as something the user can act on. */
const reverted = (reason: Reason): string => {
  switch (reason._tag) {
    case "ExecutionFailed":
      // The router ran its commands, and one of them failed with an error of its own.
      return reverted(Err.decode(errors, reason.message_));
    case "V3TooLittleReceived":
      return "The price moved more than your slippage allows. Try again, or allow more";
    case "TransactionDeadlinePassed":
    case "SignatureExpired":
      return TOO_LATE;
    case "AllowanceExpired":
    case "InsufficientAllowance":
    case "InvalidNonce":
      return "The permission given to the router was used or has expired. Try again";
    case "RevertReason":
      // What a pool of Uniswap says when it was paid less than the swap takes.
      return reason.message === "IIA"
        ? "This token takes a fee on every transfer, and cannot be swapped here"
        : `The swap would fail: ${reason.message}`;
    case "RevertUnknown":
      return "The swap would fail, and the contracts do not say why. Check your balance";
    default:
      return `The swap would fail: ${reason.message}`;
  }
};

/** A failure, for the person in front of the page. */
export const inWords = (error: Failure): string => {
  if (isUnknown(error)) {
    return "This wallet does not know the transaction. Connect the one that signed it";
  }
  switch (error._tag) {
    case "SignerRejected":
      return "You refused in your wallet. Nothing was sent";
    case "TxReverted":
      return reverted(error.reason);
    case "SwapTooLate":
      return TOO_LATE;
    case "TxDropped":
      // Until the library tells a transaction that was sped up from one that is gone.
      return error.replacedBy === undefined
        ? "The transaction is gone: replaced, or never included. Look at your wallet before you try again"
        : "You replaced the transaction in your wallet. Nothing was swapped";
    case "SignerError":
      switch (error.reason) {
        case "ChainMismatch":
        case "UnknownChain":
          return "Your wallet is on another network. Switch it, then try again";
        case "Disconnected":
          return "Connect a wallet first";
        case "Unauthorized":
          return "Your wallet is on another account now. Try again";
        default:
          // Until the library has a reason for it: each wallet has its own code, and most these words.
          return /insufficient funds/i.test(error.message)
            ? "You need some ether to pay for the gas"
            : `Your wallet could not do it: ${error.message}`;
      }
    case "TransportError":
    case "RpcError":
      return "The network does not answer. Try again in a moment";
    default:
      return error.message;
  }
};
