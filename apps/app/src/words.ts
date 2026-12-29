import type { Effect } from "effect";
import type { check } from "./programs/check.ts";
import type { follow } from "./programs/follow.ts";
import type { send } from "./programs/send.ts";
import type { sign } from "./programs/sign.ts";

/** All that can go wrong in the programs of the page. A switch fails as a signature does. */
export type Failure =
  | Effect.Error<typeof sign>
  | Effect.Error<ReturnType<typeof check>>
  | Effect.Error<typeof send>
  | Effect.Error<ReturnType<typeof follow>>;

/** What went wrong, for the person in front of the page, and what they can do. */
export const inWords = (error: Failure, isConnected: boolean): string => {
  switch (error._tag) {
    case "SignerRejected":
      // With no wallet, there was nobody to say it: they closed the list.
      return isConnected ? "You said no, and nothing was done." : "No wallet is connected.";
    case "SignerError":
      switch (error.reason._tag) {
        case "TimedOut":
          return "Your wallet did not answer in five minutes. Close its request, then try again.";
        case "RequestPending":
          return "Your wallet still shows an older request. Answer that one first.";
        case "InsufficientFunds":
          return "This account has too little ether on this network to pay the fee.";
        case "Unauthorized":
          return "Your wallet is on another account now. Try again.";
        case "ChainMismatch":
          return "Your wallet stayed on another network. Switch it, then try again.";
        case "Disconnected":
          return "Your wallet did not approve that network, or it has left this page. Disconnect, then connect it again.";
        case "Unsupported":
        case "UnknownChain":
          return "Your wallet does not have that network, or it cannot do this.";
        default:
          return `Your wallet could not do it: ${error.message}`;
      }
    case "TransportError":
    case "RpcError":
      return "The network does not answer. Try again in a moment.";
    case "TransportUnknownChain":
      return "Your wallet is on a network that this page does not have. Switch network first.";
    case "HttpClientError":
    case "SchemaError":
      return "The server did not say whether it is good. Try again in a moment.";
    case "TxUnsupported":
      return "Your wallet cannot send this. Nothing was sent.";
    case "TxReverted":
      return "It failed in its block. Only its fee was paid.";
    case "TxDropped":
      return "Your wallet sent another transaction in its place. This one was not made.";
    default:
      return "Nobody can tell what became of it. Look at the activity of your wallet before you send again.";
  }
};
