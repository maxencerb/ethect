import { type Call, Err, type Signer, type Transport, type Tx } from "@ethect/core";
import { type ContractError, errors } from "./contracts.ts";
import type { NotKept } from "./pending.ts";

/** What an action of the page fails with. */
export type Failure =
  | NotKept
  | Signer.Rejected
  | Signer.Error
  | Tx.Reverted<ContractError>
  | Tx.Dropped
  | Tx.Lost
  | Tx.Unsupported
  | Tx.NoContract
  | Tx.Partial
  | Transport.UnknownChain
  | Call.Error
  | ContractError;

/** Why the contracts refused, as something the user can act on. */
const reverted = (reason: Tx.Reverted<ContractError>["reason"]): string => {
  switch (reason._tag) {
    case "ExecutionFailed":
      // The router ran its commands, and one of them failed with an error of its own.
      return reverted(Err.decode(errors, reason.message_));
    case "V3TooLittleReceived":
      return "The price moved more than your slippage allows. Try again, or allow more";
    case "TransactionDeadlinePassed":
      return "The swap was not mined in time, and nothing was swapped. Try again";
    case "AllowanceExpired":
    case "InsufficientAllowance":
      return "The permission given to the router was used or has expired. Try again";
    case "RevertReason":
      // What a pool of Uniswap says when it was paid less than the swap takes.
      return reason.message === "IIA"
        ? "This token takes a fee on every transfer, and cannot be swapped here"
        : `The swap would fail: ${reason.message}`;
    case "TxUnexplained":
      // The chain was another when its block was made: running it again does not say why for sure.
      return "Something changed just before your transaction, and nothing was swapped. Try again";
    case "RevertUnknown":
      return "The swap would fail, and the contracts do not say why. Check your balance";
    default:
      return `The swap would fail: ${reason.message}`;
  }
};

/** A failure, for the person in front of the page. */
export const inWords = (error: Failure): string => {
  switch (error._tag) {
    case "NotKept":
      return "Your browser keeps nothing for this page, so a reload would lose what you sign. Make some room, or leave the private window, then try again";
    case "SignerRejected":
      return "You refused in your wallet. Nothing was swapped";
    case "TxReverted":
      return reverted(error.reason);
    case "TxDropped":
      return "You replaced the transaction in your wallet. Nothing was swapped";
    case "TxLost":
      return error.reason._tag === "UnknownBatch"
        ? "This wallet does not know the transaction. Connect the one that signed it"
        : "Nobody can tell what became of the transaction. Look at your wallet's activity";
    case "SignerError":
      switch (error.reason._tag) {
        case "ChainMismatch":
        case "UnknownChain":
          return "Your wallet is on another network. Switch it, then try again";
        case "Disconnected":
          return "Connect a wallet first";
        case "Unauthorized":
          return "Your wallet is on another account now. Try again";
        case "InsufficientFunds":
          return "You need some ether to pay for the gas";
        case "RequestPending":
          return "Your wallet has a request open. Answer it there, then try again";
        default:
          return `Your wallet could not do it: ${error.message}`;
      }
    case "TxNoContract":
      return "This does not exist on the network you are on. Nothing was sent";
    case "TransportError":
    case "RpcError":
      return "The network does not answer. Try again in a moment";
    default:
      return error.message;
  }
};
