/**
 * What a wallet's answer becomes when it is a refusal. These rows hold for
 * every request. A request with rows of its own reads them first.
 *
 * | The wallet answers | Failure                        |
 * | ------------------ | ------------------------------ |
 * | 4001               | `Rejected`                     |
 * | 4100               | `SignerError` `"Unauthorized"` |
 * | 4900, 4901         | `SignerError` `"Disconnected"` |
 * | anything else      | `SignerError` `"Unknown"`      |
 */
import type * as RpcError from "../../errors/RpcError.ts";
import type * as Method from "../../rpc/Method.ts";
import { Rejected, SignerError } from "../errors.ts";

/** What a wallet's error code means, as `RpcError.reason` names it. */
export type Code = RpcError.Reason["_tag"];

const reasons: Partial<Record<Code, SignerError["reason"]>> = {
  Unauthorized: "Unauthorized",
  Disconnected: "Disconnected",
  ChainDisconnected: "Disconnected",
};

/**
 * The failure of a request nobody is prompted for. `what` is what the wallet
 * was asked to do, as it reads after "The wallet could not". An answer that is
 * no JSON-RPC, or that cannot be read, is `"Unknown"` with no cause.
 */
export const failure =
  (what: string) =>
  (error: Method.Error): SignerError =>
    new SignerError({
      reason: (error._tag === "RpcError" ? reasons[error.reason._tag] : undefined) ?? "Unknown",
      message: `The wallet could not ${what}: ${error.message}`,
      ...(error._tag === "RpcError" ? { cause: error } : {}),
    });

/** The failure of a request the user answers: a no is `Rejected`. */
export const refusal =
  (what: string) =>
  (error: Method.Error): Rejected | SignerError =>
    error._tag === "RpcError" && error.reason._tag === "UserRejectedRequest"
      ? new Rejected({ message: `The user refused to ${what}` })
      : failure(what)(error);
