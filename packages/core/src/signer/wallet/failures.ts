/**
 * What a wallet's answer becomes when it is a refusal, or when it cannot be
 * read. These rows hold for every request. A request with rows of its own
 * reads them first.
 *
 * | The wallet answers                   | Failure                                          |
 * | ------------------------------------ | ------------------------------------------------ |
 * | it already asks its user something   | `SignerError` `"RequestPending"`                 |
 * | 4001                                 | `SignerRejected`                                 |
 * | 4100                                 | `SignerError` `"Unauthorized"`                   |
 * | 4900, 4901                           | `SignerError` `"Disconnected"`                   |
 * | why the node refused a transaction   | `SignerError`, as `unsent.ts` says it            |
 * | 4200, -32601, -32004                 | `SignerError` `"Unsupported"`                    |
 * | what cannot be read                  | `SignerError` `"Unknown"`, with the `CodecError` |
 * | anything else                        | `SignerError` `"Unknown"`                        |
 *
 * What it already asks comes first: Rabby says it with 4001, and its user refused nothing.
 *
 * The `CodecError` is the failure's `cause`, and holds the answer as the
 * wallet sent it: its `value`.
 */
import type { CodecError } from "../../errors/CodecError.ts";
import type * as RpcError from "../../errors/RpcError.ts";
import type * as Method from "../../rpc/Method.ts";
import { SignerRejected, SignerError } from "../errors.ts";
import * as Refusals from "../refusals.ts";
import { unsent } from "../unsent.ts";

/** What a wallet's error code means, as `RpcError.reason` names it. */
export type Code = RpcError.Reason["_tag"];

const reasons: Partial<Record<Code, SignerError["reason"]>> = {
  Unauthorized: "Unauthorized",
  Disconnected: "Disconnected",
  ChainDisconnected: "Disconnected",
  UnsupportedMethod: "Unsupported",
  MethodNotFound: "Unsupported",
  MethodNotSupported: "Unsupported",
};

// The methods of EIP-5792, whose answers have a shape to get wrong.
const eip5792 = new Set([
  "wallet_getCapabilities",
  "wallet_sendCalls",
  "wallet_getCallsStatus",
  "wallet_showCallsStatus",
]);

/** An answer of the wallet that did not fit its method: the wallet's doing, and said so. */
const unreadable = ({ method, cause }: CodecError) => {
  const shape = eip5792.has(method) ? "EIP-5792 does not allow" : "that cannot be read";
  return `The wallet answered ${method} in a shape ${shape}: ${cause.message}`;
};

/**
 * The failure of a request nobody is prompted for. `what` is what the wallet
 * was asked to do, as it reads after "The wallet could not". An answer that is
 * no JSON-RPC is `"Unknown"` with no cause. One that cannot be read is
 * `"Unknown"`, with the `CodecError` as its cause: it holds the answer.
 */
export const failure =
  (what: string) =>
  (error: Method.Error): SignerError => {
    const reason = (error._tag === "RpcError" && reasons[error.reason._tag]) || "Unknown";
    // a wallet passes on what its node does not have, with the same code
    const who =
      reason === "Unsupported"
        ? "The wallet, or the network it uses, cannot"
        : "The wallet could not";
    return new SignerError({
      reason,
      message:
        error._tag === "CodecError" && error.on === "result"
          ? unreadable(error)
          : `${who} ${what}: ${error.message}`,
      ...(error._tag === "TransportError" ? {} : { cause: error }),
    });
  };

const pending = (what: string, cause: RpcError.RpcError) =>
  new SignerError({
    reason: "RequestPending",
    message: `The wallet could not ${what}: ${cause.message}`,
    cause,
  });

/** The failure of a request the user answers: a no is `SignerRejected`. */
export const refusal =
  (what: string) =>
  (error: Method.Error): SignerRejected | SignerError => {
    if (error._tag !== "RpcError") return failure(what)(error);
    if (Refusals.isPending(error)) return pending(what, error);
    if (error.reason._tag === "UserRejectedRequest") {
      return new SignerRejected({ message: `The user refused to ${what}` });
    }
    // no node has a part in it: -32002 is about the request itself
    return error.reason._tag === "ResourceUnavailable"
      ? pending(what, error)
      : failure(what)(error);
  };

/**
 * What a request to send, or to sign a transaction, was refused with, when the wallet says it:
 * the user's no, a request that is open, or what the node behind the wallet refused. Read
 * before the rows of the request itself: Besu answers "not enough funds" with the code of a
 * method that is missing. MetaMask gives -32002 for a node that is down too: here only its
 * words say that a request is open.
 */
export const refusedToSend = (
  what: string,
  error: Method.Error,
): SignerRejected | SignerError | undefined => {
  if (error._tag !== "RpcError") return undefined;
  if (Refusals.isPending(error)) return pending(what, error);
  return error.reason._tag === "UserRejectedRequest" ? refusal(what)(error) : unsent(error);
};
