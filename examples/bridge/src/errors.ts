import type { Call, Chain, Revert, Transport, Tx } from "@ethect/core";
import type * as Portal from "@ethect/core/op-stack/OptimismPortal";
import type { Deposit, Withdrawal } from "@ethect/core/op-stack";
import type { Method } from "@ethect/core/rpc";
import { ethereum } from "./chains.ts";

/** Why the bridge reverts. */
export type PortalError = Portal.DepositError | Portal.ProveError | Portal.FinalizeError;

/** What an action of the page fails with. */
export type Failure =
  | Tx.Failure<PortalError>
  | Transport.UnknownChain
  | Call.Error
  | Method.Error
  | PortalError
  | Withdrawal.NoGame
  | Withdrawal.Undone
  | Withdrawal.ProofInvalid
  | Withdrawal.Unsupported
  | Deposit.Missing
  | Deposit.Undelivered;

/** Why the bridge refused, as something the person can act on. */
const refused = (reason: PortalError | Revert.Revert | Tx.Unexplained): string => {
  switch (reason._tag) {
    case "OptimismPortal_CallPaused":
      return "The bridge is paused. What is in it is safe: come back later";
    case "OptimismPortal_AlreadyFinalized":
      return "Somebody has finished this withdrawal already";
    case "OptimismPortal_ProofNotOldEnough":
    case "OptimismPortal_InvalidRootClaim":
    case "OptimismPortal_InvalidProofTimestamp":
      return "It is too early for this step. Look at the date below";
    case "OptimismPortal_InvalidDisputeGame":
    case "OptimismPortal_ImproperDisputeGame":
      return "The claim this proof is about was refused. Try again: another one is used";
    case "TxUnexplained":
      // The chain was another when its block was made: running it again does not say why for sure.
      return "Something changed just before your transaction, and nothing was moved. Try again";
    case "OutOfGas":
      return "The bridge has taken all the deposits it can in this block. Try again";
    default:
      return `The bridge refuses this: ${reason.message}`;
  }
};

/** A failure on a chain, for the person in front of the page. */
export const inWords = (error: Failure, chain: Chain.Chain = ethereum): string => {
  switch (error._tag) {
    case "SignerRejected":
      return "You refused in your wallet. Nothing was moved";
    case "SignerError":
      switch (error.reason._tag) {
        case "InsufficientFunds":
          return `You do not have enough ETH on ${chain.name} to pay the network fee`;
        case "UnknownChain":
          return `Your wallet does not have ${chain.name}. Add it there, then try again`;
        case "ChainMismatch":
          return `Your wallet stayed on another network. Switch it to ${chain.name}, then try again`;
        case "RequestPending":
          return "Your wallet has a request open. Answer it there, then try again";
        case "Disconnected":
          return "Connect a wallet first";
        case "Unauthorized":
          return "Your wallet is on another account now. Try again";
        case "FeeTooLow":
          return "The network fee went up. Try again";
        default:
          return `Your wallet could not do it: ${error.message}`;
      }
    case "TxReverted":
      return refused(error.reason);
    case "TxNoContract":
      return "The bridge is not on the network you are on. Nothing was sent";
    case "TxDropped":
      return "You replaced this transaction in your wallet. Nothing was moved";
    case "TxLost":
      return error.reason._tag === "NonceTaken"
        ? "Another transaction took the place of this one. Look at your wallet's activity"
        : "Nobody can tell what became of the transaction. Look at your wallet's activity";
    case "WithdrawalNoGame":
      return "The claims there are do not hold your withdrawal yet. Try again in half an hour";
    case "WithdrawalUndone":
      return `${chain.name} took this withdrawal back: what you moved is in your account there`;
    case "ProofInvalid":
      return "The node we use gave a wrong proof. Nothing was sent. Try again later";
    case "TransportError":
    case "RpcError":
    case "CodecError":
      return `${chain.name} does not answer. Try again in a moment`;
    default:
      return error.message;
  }
};
