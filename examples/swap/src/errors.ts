import { type Call, Err, type Revert, type Signer, type Transport, type Tx } from "@ethect/core";
import { type ContractError, errors } from "./contracts.ts";
import { isUnknown } from "./pending.ts";
import type { SwapTooLate } from "./swap.ts";

/** What an action of the page fails with. */
export type Failure =
  | Signer.Rejected
  | Signer.Error
  | Tx.Reverted<ContractError>
  | Tx.Dropped
  | Tx.Unsupported
  | Tx.Partial
  | Transport.UnknownChain
  | Call.Error
  | ContractError
  | SwapTooLate;

const TOO_LATE = "The swap was not mined in time, and nothing was swapped. Try again";

/** Why the contracts refused, as something the user can act on. */
const reverted = (reason: ContractError | Revert.Revert): string => {
  switch (reason._tag) {
    case "ExecutionFailed":
      // The router ran its commands, and one of them failed with an error of its own.
      return reverted(Err.decode(errors, reason.message));
    case "V3TooLittleReceived":
      return "The price moved more than your slippage allows. Try again, or allow more";
    case "TransactionDeadlinePassed":
      return TOO_LATE;
    case "AllowanceExpired":
    case "InsufficientAllowance":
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
      return "You refused in your wallet. Nothing was swapped";
    case "TxReverted":
      return reverted(error.reason);
    case "SwapTooLate":
      return TOO_LATE;
    case "TxDropped":
      // Until the library tells a transaction that was sped up from one that is gone.
      return error.replacedBy === undefined
        ? "The network does not know this transaction: replaced, or never passed on. Look at your wallet's activity"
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
