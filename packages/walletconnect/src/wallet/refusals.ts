/**
 * What an app is told when the signer did not do what it asked.
 *
 * | The signer fails with                         | The app is told                               |
 * | --------------------------------------------- | --------------------------------------------- |
 * | `Signer.Rejected`                             | 4001                                          |
 * | `Tx.Unsupported` `"atomic"`                   | 5760                                          |
 * | `Tx.Unsupported` `"upgradeRejected"`          | 5750                                          |
 * | `Tx.Unsupported` `"capability"`               | 5700                                          |
 * | `Tx.Unsupported`, any other                   | 4200                                          |
 * | a call would revert                           | 3, with the revert data, as a node says it    |
 * | the node refused                              | the code and the words of the node            |
 * | `Signer.Error` `"Unauthorized"`               | 4100                                          |
 * | `Signer.Error` `"UnknownChain"`, `"ChainMismatch"` | 4901                                     |
 * | anything else                                 | -32603. When it was sending: it may have sent |
 *
 * Only the first rows are certain. What stopped a transaction in any other way says nothing of where
 * the transaction is, and an app that reads "refused" has its user pay again.
 *
 * An app is a stranger: the address of the wallet's node, which may hold a key, is never told.
 */
import type * as Signer from "@ethect/core/Signer";
import type * as Transport from "@ethect/core/Transport";
import type * as Tx from "@ethect/core/Tx";
import { Refusal } from "../protocol/messages.ts";
import { codes } from "./codes.ts";

/** What a signer fails with, whether it signs or sends. */
type Failure =
  | InstanceType<typeof Signer.Rejected>
  | InstanceType<typeof Signer.Error>
  | InstanceType<typeof Signer.Estimate.Reverted>
  | InstanceType<typeof Tx.Unsupported>
  | InstanceType<typeof Tx.Partial>
  | Transport.Error;

const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;

/** A message with no address in it, and no full stop at its end. */
const shown = (message: string) => message.replace(ADDRESS, "(address)").replace(/\.$/, "");

const refuse = (code: number, message: string, data?: unknown) =>
  new Refusal({ code, message, ...(data === undefined ? {} : { data }) });

const unsupported: Readonly<Record<string, number>> = {
  atomic: codes.atomicityNotSupported,
  capability: codes.unsupportedCapability,
  upgradeRejected: codes.upgradeRejected,
};

const unable: Readonly<Record<string, number>> = {
  Unauthorized: codes.unauthorized,
  ChainMismatch: codes.chainDisconnected,
  UnknownChain: codes.chainDisconnected,
};

/** What an app is told. `sending` says whether a transaction may be out. */
export const refusalOf = (error: Failure, sending: boolean): Refusal => {
  switch (error._tag) {
    case "SignerRejected":
      return refuse(codes.rejected, "The user refused the request");
    case "TxUnsupported":
      return refuse(unsupported[error.reason] ?? codes.unsupported, shown(error.message));
    case "EstimateReverted":
      return refuse(codes.reverted, `execution reverted: ${error.message}`, error.data);
    case "RpcError":
      return refuse(error.code, shown(error.message));
    case "SignerError": {
      const code = unable[error.reason];
      if (code !== undefined) return refuse(code, shown(error.message));
    }
  }
  // Of what a node or a socket failed with, an app is told no more than that it did.
  const why =
    error._tag === "TransportError"
      ? "The node of the wallet did not answer"
      : shown(error.message);
  return refuse(
    codes.internal,
    sending ? `${why}. It may have been sent: look in the wallet before you ask again` : why,
  );
};
