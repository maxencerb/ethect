import type { Call, Signer, Transport, Tx } from "@ethect/core";
import type { ContractError } from "./contracts.ts";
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
    case "AllCapsReached":
      return "This vault is full. Try a smaller amount, or another vault";
    case "NotEnoughLiquidity":
      return "The vault has lent too much to pay this back now. Try a smaller amount";
    case "TxUnexplained":
      // The chain was another when its block was made: running it again does not say why for sure.
      return "Something changed just before your transaction, and nothing was moved. Try again";
    case "RevertUnknown":
      return "The vault refuses this, and does not say why. Check your balance";
    default:
      return `The vault refuses this: ${reason.message}`;
  }
};

/** A failure, for the person in front of the page. */
export const inWords = (error: Failure): string => {
  switch (error._tag) {
    case "NotKept":
      return "Your browser keeps nothing for this page, so a reload would lose what you sign. Make some room, or leave the private window, then try again";
    case "SignerRejected":
      return "You refused in your wallet. Nothing was moved";
    case "TxReverted":
      return reverted(error.reason);
    case "TxDropped":
      return "You replaced the transaction in your wallet. Nothing was moved";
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
