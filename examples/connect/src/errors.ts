import { Option } from "effect";
import type { Address, Amount, Signer, Transport, Tx } from "@ethect/core";
import { WalletConnect } from "@ethect/walletconnect";

/** What can go wrong on this page: a wallet, a payment, or what was typed. */
export type Failure =
  | Signer.Rejected
  | Signer.Error
  | Address.InvalidAddressError
  | Amount.Error
  | Tx.Failure<never, Transport.UnknownChain>;

/** A failure, for the person in front of the page. */
export const inWords = (error: Failure): string => {
  switch (error._tag) {
    case "SignerRejected":
      return "You refused in your wallet";
    case "SignerError":
      switch (Option.getOrUndefined(WalletConnect.reasonOf(error))?._tag) {
        case "NoAnswer":
          return "Your phone did not answer. Look in its wallet before you try again";
        case "Unreachable":
          return "You are offline, or WalletConnect is. Nothing was sent";
        case "ProjectId":
          return "WalletConnect is not set up for this site";
        default:
          return error.message;
      }
    case "TransportError":
      return "The network does not answer. Try again in a moment";
    default:
      return error.message;
  }
};
