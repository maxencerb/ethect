import type { Error } from "./service.ts";
import type { When } from "./Transport.ts";

/** What a node answers when it cannot serve a call that another node could. */
const refusals: ReadonlySet<string> = new Set([
  "MethodNotFound",
  "MethodNotSupported",
  "LimitExceeded",
  "ResourceUnavailable",
  "InternalError",
  "ExecutionTimeout",
]);

/**
 * Tells whether a failure is the node's, and not the answer to the call: the default `when` of
 * `Transport.fallback` and `Transport.weighted`.
 *
 * ```text
 * moves on     the node was not reached: Unreachable, ConnectionLost, an HTTP status, an
 *              answer that is not JSON-RPC
 *              the node cannot serve the call: MethodNotFound, MethodNotSupported,
 *              LimitExceeded, ResourceUnavailable, InternalError, ExecutionTimeout
 * stays        a revert, bad params, InvalidInput (-32000), a rejected transaction, a request
 *              that cannot be written: another node gives the same answer
 * ```
 */
export const isNodeFailure: When = (error: Error): boolean =>
  error._tag === "TransportError"
    ? error.reason._tag !== "Unserializable"
    : refusals.has(error.reason._tag);
