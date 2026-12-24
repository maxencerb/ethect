import { refusesAll } from "./failures.ts";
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

/** The failures of a transport that are the program's: what it sent, and what it was given. */
const own: ReadonlySet<string> = new Set(["Unserializable", "WrongChain", "Closed"]);

/**
 * Tells whether a failure is the node's, and not the answer to the call: the default `when` of
 * `Transport.fallback` and `Transport.weighted`.
 *
 * ```text
 * moves on     the node was not reached, or did not answer: Unreachable, ConnectionLost,
 *              Timeout, an HTTP status, an answer that is not JSON-RPC
 *              it refuses any request: over its rate, HTTP 401, 403 or 5xx
 *              the node cannot serve the call: MethodNotFound, MethodNotSupported,
 *              LimitExceeded, ResourceUnavailable, InternalError, ExecutionTimeout
 * stays        a revert, bad params, InvalidInput (-32000), a rejected transaction, a request
 *              that cannot be written: another node gives the same answer
 *              a transport on another chain, or whose layer was released
 * ```
 */
export const isNodeFailure: When = (error: Error): boolean =>
  error._tag === "TransportError"
    ? !own.has(error.reason._tag)
    : refusals.has(error.reason._tag) || refusesAll(error);
