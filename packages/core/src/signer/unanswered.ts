import type { Error } from "../transport/service.ts";
import { SignerError } from "./errors.ts";

/**
 * What a node could not say, as the failure of the signer that asked it. Its reason is `Unknown`:
 * `Disconnected` is about a wallet, and an app answers it by asking its user to connect.
 */
export const unanswered = (error: Error): SignerError =>
  new SignerError({
    reason: { _tag: "Unknown" },
    message: error.message,
    ...(error._tag === "RpcError" && { cause: error }),
  });
