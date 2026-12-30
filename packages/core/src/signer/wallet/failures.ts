/**
 * What a wallet's answer becomes when it is a refusal, or when it cannot be
 * read. These rows hold for every request. A request with rows of its own
 * reads them first.
 *
 * | The wallet answers                 | Failure                                        |
 * | ---------------------------------- | ---------------------------------------------- |
 * | it already asks its user something | `SignerError` `RequestPending`                 |
 * | 4001, 5000, or the words of a no   | `SignerRejected`                               |
 * | what it signs is for another chain | `SignerError` `ChainMismatch`                  |
 * | 4100                               | `SignerError` `Unauthorized`                   |
 * | 4900, 4901                         | `SignerError` `Disconnected`                   |
 * | 4902                               | `SignerError` `UnknownChain`                   |
 * | why the node refused a transaction | `SignerError`, as `unsent.ts` says it          |
 * | 4200, -32601, -32004               | `SignerError` `Unsupported`                    |
 * | what cannot be read                | `SignerError` `Unknown`, with the `CodecError` |
 * | anything else                      | `SignerError` `Unknown`                        |
 *
 * What it already asks comes first: Rabby says it with 4001, and its user refused nothing. It
 * also says with 4001 that it holds no account: `Unauthorized`.
 *
 * The `CodecError` is the failure's `cause`, and holds the answer as the
 * wallet sent it: its `value`.
 */
import { Effect } from "effect";
import type { CodecError } from "../../errors/CodecError.ts";
import type * as RpcError from "../../errors/RpcError.ts";
import type * as Method from "../../rpc/Method.ts";
import { SignerRejected, SignerError } from "../errors.ts";
import * as Refusals from "../refusals.ts";
import { unsent } from "../unsent.ts";

/** What a wallet's error code means, as `RpcError.reason` names it. */
export type Code = RpcError.Reason["_tag"];

const reasons: Partial<Record<Code, SignerError["reason"]>> = {
  Unauthorized: { _tag: "Unauthorized" },
  Disconnected: { _tag: "Disconnected" },
  ChainDisconnected: { _tag: "Disconnected" },
  UnrecognizedChain: { _tag: "UnknownChain" },
  UnsupportedMethod: { _tag: "Unsupported" },
  MethodNotFound: { _tag: "Unsupported" },
  MethodNotSupported: { _tag: "Unsupported" },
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
 * no JSON-RPC is `Unknown` with no cause. One that cannot be read is
 * `Unknown`, with the `CodecError` as its cause: it holds the answer.
 */
export const failure =
  (what: string) =>
  (error: Method.Error): SignerError => {
    const reason: SignerError["reason"] = (error._tag === "RpcError" &&
      reasons[error.reason._tag]) || { _tag: "Unknown" };
    // a wallet passes on what its node does not have, with the same code
    const who =
      reason._tag === "Unsupported"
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

const because = (reason: SignerError["reason"], what: string, cause: RpcError.RpcError) =>
  new SignerError({ reason, message: `The wallet could not ${what}: ${cause.message}`, cause });

/**
 * What any request that prompts may be refused with, whatever it asks: a request that is already
 * open, another chain than the wallet is on, or the user's no. The words come before the code:
 * Rabby writes 4001 for a no and for an open request, and while it holds no account. `chainId` is
 * the chain it asks its user to go to, when it asks that.
 */
export const prompted = (
  what: string,
  error: Method.Error,
  chainId?: number,
): SignerRejected | SignerError | undefined => {
  if (error._tag !== "RpcError") return undefined;
  if (Refusals.isPending(error)) return because({ _tag: "RequestPending" }, what, error);
  if (Refusals.isElsewhere(error)) return because({ _tag: "ChainMismatch" }, what, error);
  if (!Refusals.isRejected(error)) return undefined;
  return Refusals.isAccountless(error)
    ? because({ _tag: "Unauthorized" }, what, error)
    : new SignerRejected({
        message: `The user refused to ${what}`,
        ...(chainId !== undefined && { chainId }),
      });
};

/** The failure of a request the user answers: a no is `SignerRejected`. */
export const refusal =
  (what: string, chainId?: number) =>
  (error: Method.Error): SignerRejected | SignerError =>
    prompted(what, error, chainId) ??
    // no node has a part in it: -32002 is about the request itself
    (error._tag === "RpcError" && error.reason._tag === "ResourceUnavailable"
      ? because({ _tag: "RequestPending" }, what, error)
      : failure(what)(error));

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
): SignerRejected | SignerError | undefined =>
  prompted(what, error) ?? (error._tag === "RpcError" ? unsent(error) : undefined);

/**
 * What to do when the wallet does not know the chain it is asked to switch to: it answers 4902.
 * Rainbow answers -32600, "invalid request": the request was a valid one, so it says the same.
 */
export const orUnknownChain =
  <A2, E2, R2>(instead: (cause: RpcError.RpcError) => Effect.Effect<A2, E2, R2>) =>
  <A, R>(change: Effect.Effect<A, Method.Error | SignerError, R>) =>
    Effect.catchReasons(change, "RpcError", {
      UnrecognizedChain: (_, cause) => instead(cause),
      InvalidRequest: (_, cause) => instead(cause),
    });
