import type { Effect } from "effect";
import type { Call } from "@ethect/core";
import type { deposit, withdraw } from "./deposit.ts";
import { isUnknown, type settle } from "./pending.ts";

type Failure =
  | Call.Error
  | Effect.Error<
      ReturnType<typeof deposit> | ReturnType<typeof withdraw> | ReturnType<typeof settle>
    >;

/** Why a call reverted. Undefined for what only a developer reads. */
const reverted = (reason: unknown): string | undefined => {
  const { _tag, message } = reason as { readonly _tag: string; readonly message: string };
  switch (_tag) {
    case "AllCapsReached":
      return "This vault is full. Try a smaller amount, or another vault";
    case "NotEnoughLiquidity":
      return "The vault has lent too much to pay this back now. Try a smaller amount";
    case "SlippageExceeded":
      return "The price of a share moved while you signed. Try again";
    case "DeadlinePassed":
      return "The signature is too old. Try again";
    case "RevertReason":
      return message;
    default:
      return undefined;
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
      return reverted(error.reason) ?? "The transaction failed, and nothing was moved";
    case "TxDropped":
      // Until the library tells a transaction that was sped up from one that is gone.
      return error.replacedBy === undefined
        ? "The transaction is gone: replaced, or never included. Look at your wallet before you try again"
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
      return reverted(error) ?? error.message;
  }
};
