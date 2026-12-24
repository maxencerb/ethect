import type { Call, Revert, Signer, Transport, Tx } from "@ethect/core";
import type { ContractError } from "./contracts.ts";
import { isUnknown } from "./pending.ts";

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
  | ContractError;

/** Why the contracts refused, as something the user can act on. */
const reverted = (reason: ContractError | Revert.Revert): string => {
  switch (reason._tag) {
    case "AllCapsReached":
      return "This vault is full. Try a smaller amount, or another vault";
    case "NotEnoughLiquidity":
      return "The vault has lent too much to pay this back now. Try a smaller amount";
    case "RevertUnknown":
      return "The vault refuses this, and does not say why. Check your balance";
    default:
      return `The vault refuses this: ${reason.message}`;
  }
};

/** A failure, for the person in front of the page. */
export const inWords = (error: Failure): string => {
  if (isUnknown(error)) {
    return "This wallet does not know the transaction. Connect the one that signed it";
  }
  switch (error._tag) {
    case "SignerRejected":
      return "You refused in your wallet. Nothing was moved";
    case "TxReverted":
      return reverted(error.reason);
    case "TxDropped":
      // Until the library tells a transaction that was sped up from one that is gone.
      return error.replacedBy === undefined
        ? "The network does not know this transaction: replaced, or never passed on. Look at your wallet's activity"
        : "You replaced the transaction in your wallet. Nothing was moved";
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
