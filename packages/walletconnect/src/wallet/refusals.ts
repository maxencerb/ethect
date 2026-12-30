/**
 * What an app is told when the signer did not do what it asked.
 *
 * | The signer fails with                          | The app is told                         |
 * | ---------------------------------------------- | --------------------------------------- |
 * | `Signer.Rejected`                              | 4001                                    |
 * | `Tx.Unsupported` `Atomic`                      | 5760                                    |
 * | `Tx.Unsupported` `UpgradeRejected`             | 5750                                    |
 * | `Tx.Unsupported` `Capability`                  | 5700                                    |
 * | `Tx.Unsupported`, any other                    | 4200                                    |
 * | a call would revert                            | 3, with the revert data, as a node does |
 * | `Signer.Error`, what the transaction lacks     | -32000, in the words nodes have for it  |
 * | `Signer.Error` `Unauthorized`                  | 4100                                    |
 * | `Signer.Error` `UnknownChain`, `ChainMismatch` | 4901                                    |
 * | `Signer.Error` `GasPriceTooHigh`, `FeeTooHigh` | -32603, with `{ sent: false }`, and     |
 * |                                                | that gas costs more than it pays        |
 * | anything else                                  | -32603, with `{ sent: false }`          |
 * | `Tx.Lost`                                      | -32603, and that it may have been sent  |
 *
 * All rows but the last one say that nothing was sent: that is what a failure of `Sender.submit`
 * means. Nobody can say it of the last one, and an app that reads "refused" has its user pay again.
 *
 * An app takes -32603 for no answer, and is right to: most wallets say it of a transaction that is
 * out. An app of this library knows by `{ sent: false }` that it can ask again.
 *
 * An app is a stranger, and it shows what it is told: it gets a sentence of this file. What the
 * signer or the node said is for the log: it may name the address of the node, which may hold a
 * key.
 */
import { Effect } from "effect";
import type * as Signer from "@ethect/core/Signer";
import type * as Transport from "@ethect/core/Transport";
import type * as Tx from "@ethect/core/Tx";
import type { Refusal } from "../protocol/messages.ts";
import { codes, internal, refusal } from "./codes.ts";

/** What a signer fails with, whether it signs or sends. */
type Failure =
  | InstanceType<typeof Signer.Rejected>
  | InstanceType<typeof Signer.Error>
  | InstanceType<typeof Signer.Estimate.Reverted>
  | InstanceType<typeof Tx.Unsupported>
  | InstanceType<typeof Tx.Partial>
  | InstanceType<typeof Tx.Lost>
  | Transport.Error;

/** The reasons an app is told something of its own for. */
const unable: Readonly<
  Partial<
    Record<
      InstanceType<typeof Tx.Unsupported | typeof Signer.Error>["reason"]["_tag"],
      readonly [code: number, told: string]
    >
  >
> = {
  Atomic: [codes.atomicityNotSupported, "The wallet cannot do these calls as one"],
  Capability: [codes.unsupportedCapability, "The wallet lacks a capability this asks for"],
  UpgradeRejected: [
    codes.upgradeRejected,
    "The user refused the upgrade of the account that this needs",
  ],
  Unauthorized: [codes.unauthorized, "The wallet cannot sign for this account"],
  ChainMismatch: [codes.chainDisconnected, "The wallet is on another chain"],
  UnknownChain: [codes.chainDisconnected, "The wallet does not know this chain"],
  InsufficientFunds: [
    codes.invalidInput,
    "insufficient funds: the account cannot pay the value and the fee of this transaction",
  ],
  GasTooLow: [
    codes.invalidInput,
    "intrinsic gas too low: this transaction needs more gas than it was given",
  ],
  FeeTooLow: [
    codes.invalidInput,
    "transaction underpriced: the network does not take a fee this low",
  ],
  ReplacementUnderpriced: [
    codes.invalidInput,
    "replacement transaction underpriced: another transaction of the account waits in its place",
  ],
};

/** What an app is told of what was to be signed or sent. */
const refusalOf = (error: Failure): Refusal => {
  switch (error._tag) {
    case "SignerRejected":
      return refusal(codes.rejected, "The user refused the request");
    case "EstimateReverted":
      return refusal(codes.reverted, "execution reverted: the call would revert", error.data);
    case "TxUnsupported":
      return refusal(
        ...(unable[error.reason._tag] ?? [codes.unsupported, "The wallet cannot do this"]),
      );
    case "SignerError": {
      const why = unable[error.reason._tag];
      if (why !== undefined) return refusal(...why);
      break;
    }
    case "TxLost":
    case "TxPartial":
      return internal(
        "The wallet cannot say whether it sent this. It may have been sent: look in the wallet before you ask again",
      );
  }
  const why =
    error._tag === "TransportError"
      ? "The node of the wallet did not answer"
      : error._tag === "RpcError"
        ? "The node of the wallet did not take this"
        : error.reason._tag === "GasPriceTooHigh" || error.reason._tag === "FeeTooHigh"
          ? // what the maximum is, is between the wallet and its owner
            "The gas costs more than the wallet pays: ask again later, or with a lower fee"
          : "The wallet could not do this";
  return refusal(codes.internal, why, { sent: false });
};

const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;

/** Has an app told what a signer failed with, and the log what it said. */
export const refusing = (error: Failure): Effect.Effect<never, Refusal> => {
  const told = refusalOf(error);
  const said = error.message.slice(0, 1_000).replace(ADDRESS, "(address)");
  return Effect.andThen(
    told.code === codes.rejected
      ? Effect.void
      : Effect.logWarning(`The app was told "${told.message}". What the signer said: ${said}`),
    Effect.fail(told),
  );
};
