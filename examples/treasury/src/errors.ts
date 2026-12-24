import type { Signer, Transport, Tx } from "@ethect/core";

/** What asking for payments fails with. */
export type Failure = Tx.Failure<never> | Transport.UnknownChain;

/** Which payment a call is: `Tx` counts the calls from 0, a person counts from 1. */
const which = (call: number | undefined) =>
  call === undefined ? "A payment" : `Payment ${call + 1}`;

/** A failure, for the person in front of the page. */
export const inWords = (error: Failure): string => {
  switch (error._tag) {
    case "SignerRejected":
      return "You refused. Nothing was sent";
    case "TxReverted":
      return `${which(error.call)} cannot be made: ${reverted(error.reason)}`;
    case "TxDropped":
      return error.replacedBy === undefined
        ? "The network does not know what your wallet sent"
        : "You replaced this in your wallet, and nothing of it was paid";
    case "TxUnsupported":
      return "This wallet cannot make these payments. Try another wallet";
    case "SignerError":
      return refused(error);
    case "TransportError":
      return "The network does not answer. Try again in a moment";
    case "RpcError":
      return `The network refuses this: ${error.message}`;
    default:
      return error.message;
  }
};

const reverted = (reason: Tx.Reverted<never>["reason"]) =>
  reason._tag === "RevertReason"
    ? `“${reason.message}”`
    : "who gets it refuses it, and does not say why";

const refused = ({ reason, message }: Signer.Error): string => {
  switch (reason) {
    case "InsufficientFunds":
      return "There is not enough ether for the payments and the network fee";
    case "RequestPending":
      return "Your wallet already asks for something. Answer it there, then try again";
    case "ChainMismatch":
    case "UnknownChain":
      return "Your wallet is on another network. Switch it, then try again";
    case "Unauthorized":
      return "Your wallet is on another account now. Try again";
    case "Disconnected":
      return "Your wallet is gone. Connect it, then try again";
    case "UnknownBatch":
      return "This wallet does not know these payments. Connect the one that sent them";
    default:
      return message;
  }
};
