/**
 * What a wallet's answer becomes when it is a refusal, or when it cannot be
 * read. These rows hold for every request. A request with rows of its own
 * reads them first.
 *
 * | The wallet answers  | Failure                                          |
 * | ------------------- | ------------------------------------------------ |
 * | 4001                | `SignerRejected`                                 |
 * | 4100                | `SignerError` `"Unauthorized"`                   |
 * | 4900, 4901          | `SignerError` `"Disconnected"`                   |
 * | what cannot be read | `SignerError` `"Unknown"`, with the `CodecError` |
 * | anything else       | `SignerError` `"Unknown"`                        |
 *
 * The `CodecError` is the failure's `cause`, and holds the answer as the
 * wallet sent it: its `value`.
 */
import { Effect } from "effect";
import type { CodecError } from "../../errors/CodecError.ts";
import type * as RpcError from "../../errors/RpcError.ts";
import type * as Method from "../../rpc/Method.ts";
import { SignerRejected, SignerError } from "../errors.ts";

/** What a wallet's error code means, as `RpcError.reason` names it. */
export type Code = RpcError.Reason["_tag"];

const reasons: Partial<Record<Code, SignerError["reason"]>> = {
  Unauthorized: "Unauthorized",
  Disconnected: "Disconnected",
  ChainDisconnected: "Disconnected",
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
  (error: Method.Error): SignerError =>
    new SignerError({
      reason: (error._tag === "RpcError" ? reasons[error.reason._tag] : undefined) ?? "Unknown",
      message:
        error._tag === "CodecError" && error.on === "result"
          ? unreadable(error)
          : `The wallet could not ${what}: ${error.message}`,
      ...(error._tag === "TransportError" ? {} : { cause: error }),
    });

/** The failure of a request the user answers: a no is `SignerRejected`. */
export const refusal =
  (what: string) =>
  (error: Method.Error): SignerRejected | SignerError =>
    error._tag === "RpcError" && error.reason._tag === "UserRejectedRequest"
      ? new SignerRejected({ message: `The user refused to ${what}` })
      : failure(what)(error);

/**
 * What to do when the wallet does not know the chain it is asked to switch to: it answers 4902.
 * Rainbow answers -32600, "invalid request": the request was a valid one, so it says the same.
 */
export const orUnknownChain =
  <A2, E2, R2>(instead: (cause: RpcError.RpcError) => Effect.Effect<A2, E2, R2>) =>
  <A, R>(change: Effect.Effect<A, Method.Error, R>) =>
    Effect.catchReasons(change, "RpcError", {
      UnrecognizedChain: (_, cause) => instead(cause),
      InvalidRequest: (_, cause) => instead(cause),
    });
