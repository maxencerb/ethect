/**
 * What an app is told when the signer did not do what it asked.
 *
 * | The signer fails with                              | The app is told                         |
 * | -------------------------------------------------- | --------------------------------------- |
 * | `Signer.Rejected`                                  | 4001                                    |
 * | `Tx.Unsupported` `"atomic"`                        | 5760                                    |
 * | `Tx.Unsupported` `"upgradeRejected"`               | 5750                                    |
 * | `Tx.Unsupported` `"capability"`                    | 5700                                    |
 * | `Tx.Unsupported`, any other                        | 4200                                    |
 * | a call would revert                                | 3, with the revert data, as a node does |
 * | a node that says what the transaction lacks        | -32000, as most nodes do                |
 * | `Signer.Error` `"Unauthorized"`                    | 4100                                    |
 * | `Signer.Error` `"UnknownChain"`, `"ChainMismatch"` | 4901                                    |
 * | anything else                                      | -32603                                  |
 *
 * All rows but the last one are certain. What stopped a transaction in any other way says nothing of
 * where the transaction is, and an app that reads "refused" has its user pay again. So the last one
 * says that it may have been sent.
 *
 * An app is a stranger, and it shows what it is told: it gets a sentence of this file. What the signer
 * or the node said is for the log: it may name the address of the node, which may hold a key.
 */
import { Effect } from "effect";
import type { RpcError } from "@ethect/core/RpcError";
import type * as Signer from "@ethect/core/Signer";
import type * as Transport from "@ethect/core/Transport";
import type * as Tx from "@ethect/core/Tx";
import type { Refusal } from "../protocol/messages.ts";
import { codes, refusal } from "./codes.ts";

/** What a signer fails with, whether it signs or sends. */
type Failure =
  | InstanceType<typeof Signer.Rejected>
  | InstanceType<typeof Signer.Error>
  | InstanceType<typeof Signer.Estimate.Reverted>
  | InstanceType<typeof Tx.Unsupported>
  | InstanceType<typeof Tx.Partial>
  | Transport.Error;

/** What a node says of a transaction that none takes: by its code, or in the words most of them have. */
const lacking: ReadonlyArray<readonly [reason: string, words: RegExp, told: string]> = [
  [
    "InsufficientFunds",
    /insufficient (?:funds|balance)/i,
    "insufficient funds: the account cannot pay the value and the fee of this transaction",
  ],
  [
    "IntrinsicGasTooLow",
    /intrinsic gas too low/i,
    "intrinsic gas too low: this transaction needs more gas than it was given",
  ],
  [
    "BlockGasLimitExceeded",
    /exceeds block gas limit/i,
    "exceeds block gas limit: this transaction asks for more gas than a block has",
  ],
];

/**
 * Whether a node refused a transaction for good, and why. Anything else a node answers may come after
 * the transaction got through: a second attempt that was one too many, a time that was over, a nonce
 * that this very transaction used.
 */
const refusedFor = ({ message, reason }: RpcError): string | undefined =>
  lacking.find(([name, words]) => reason._tag === name || words.test(message))?.[2];

const unable: Readonly<Record<string, readonly [code: number, told: string]>> = {
  atomic: [codes.atomicityNotSupported, "The wallet cannot do these calls as one"],
  capability: [codes.unsupportedCapability, "The wallet lacks a capability this asks for"],
  upgradeRejected: [
    codes.upgradeRejected,
    "The user refused the upgrade of the account that this needs",
  ],
  Unauthorized: [codes.unauthorized, "The wallet cannot sign for this account"],
  ChainMismatch: [codes.chainDisconnected, "The wallet is on another chain"],
  UnknownChain: [codes.chainDisconnected, "The wallet does not know this chain"],
};

/** What an app is told. `sending` says whether a transaction may be out. */
export const refusalOf = (error: Failure, sending: boolean): Refusal => {
  switch (error._tag) {
    case "SignerRejected":
      return refusal(codes.rejected, "The user refused the request");
    case "EstimateReverted":
      return refusal(codes.reverted, "execution reverted: the call would revert", error.data);
    case "TxUnsupported":
      return refusal(...(unable[error.reason] ?? [codes.unsupported, "The wallet cannot do this"]));
    case "SignerError": {
      const why = unable[error.reason];
      if (why !== undefined) return refusal(...why);
      break;
    }
    case "RpcError": {
      const why = refusedFor(error);
      if (why !== undefined) return refusal(codes.invalidInput, why);
    }
  }
  const why =
    error._tag === "TransportError"
      ? "The node of the wallet did not answer"
      : error._tag === "RpcError"
        ? "The node of the wallet did not take this"
        : "The wallet could not do this";
  return refusal(
    codes.internal,
    sending ? `${why}. It may have been sent: look in the wallet before you ask again` : why,
  );
};

const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;

/** Has an app told what a signer failed with, and the log what it said. */
export const refusing =
  (sending: boolean) =>
  (error: Failure): Effect.Effect<never, Refusal> => {
    const told = refusalOf(error, sending);
    const said = error.message.slice(0, 1_000).replace(ADDRESS, "(address)");
    return Effect.andThen(
      told.code === codes.rejected
        ? Effect.void
        : Effect.logWarning(`The app was told "${told.message}". What the signer said: ${said}`),
      Effect.fail(told),
    );
  };
