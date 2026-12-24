import { Err, type Revert, type Signer, type Tx } from "@ethect/core";
import type { Effect } from "effect";
import type { ServerError } from "./ask.ts";
import { errors } from "./contracts.ts";
import type { prepare, settle, sign } from "./operation.ts";

type ContractError = InstanceType<(typeof errors)[number]>;

/** What the page can fail with. */
export type Failure =
  | Effect.Error<ReturnType<typeof prepare | typeof sign | typeof settle>>
  | ServerError
  | Signer.Rejected
  | Signer.Error;

/** Why the contracts refused, as something the person can act on. */
const reverted = (
  reason: Tx.Reverted<ContractError>["reason"] | ContractError | Revert.Revert,
): string => {
  switch (reason._tag) {
    case "AllCapsReached":
      return "The vault is full. Try a smaller amount";
    case "NotEnoughLiquidity":
      return "The vault has lent too much to pay this back now. Try a smaller amount";
    case "TxUnexplained":
      return "Something changed just before, and nothing was moved. Try again";
    case "RevertUnknown":
      return "The account refuses this, and does not say why. Nothing was moved";
    default:
      return `This cannot be done: ${reason.message}`;
  }
};

/** Whether a service was not reached: it says nothing of what was asked. */
export const isAway = ({ _tag }: Failure) => _tag === "TransportError" || _tag === "RpcError";

/** Whether the app does not pay for this, and the person can do it with their USDC. */
export const isUnpaid = (error: Failure) =>
  error._tag === "UserOperationRefused" && error.reason._tag === "Paymaster";

/** A failure, for the person in front of the page. */
export const inWords = (error: Failure): string => {
  switch (error._tag) {
    case "SignerRejected":
      return "You closed the passkey prompt. Nothing was done";
    case "UserOperationRefused":
      switch (error.reason._tag) {
        case "Paymaster":
          return `${error.cause?.message ?? "The gas of this is not paid for"}. Nothing was moved`;
        case "Expired":
          return "This was prepared more than ten minutes ago. Nothing was moved: start again";
        case "Nonce":
        case "Deployment":
          return "Something else left your account first. Nothing was moved: start again";
        case "Fees":
          return "The price of gas has gone up. Nothing was moved: start again";
        default:
          return `This was refused, and nothing was moved: ${error.message}`;
      }
    case "EstimateReverted":
      return reverted(Err.decode(errors, error.data ?? "0x"));
    case "TxReverted":
      // The vault did not refuse: what is left was not enough for the gas, which is taken last.
      if (error.undone) {
        return "Nothing was moved. There may not be enough USDC left for the gas: try a smaller amount";
      }
      return reverted(error.reason);
    case "TxDropped":
      return "Something else left your account first. Nothing was moved: start again";
    case "TxLost":
      return "Nobody knows this operation any more. Look at your balance: if nothing moved, start again. Only one of the two can run";
    case "TransportError":
    case "RpcError":
      return "The network does not answer. Try again in a moment";
    default:
      return error.message;
  }
};
