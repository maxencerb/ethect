/**
 * What a failure says of the node, whatever was asked. A JSON-RPC error and a transport failure
 * both have an HTTP status when the server gave one: what is read here is read of either.
 *
 * ```text
 * isRateLimited   the node takes fewer requests than it was sent: this one did not run
 * refusesAll      the server refuses any request, large or small: over its rate, 401, 403, 5xx
 * isGone          the connection went, or was not made: the next one may be there
 * isTransient     the same request may be answered in a moment
 * isUntaken       the node certainly did not take this request
 * isTaken         it has the transaction, and no block had it in time
 * ```
 */
import type { Error } from "./service.ts";

/** The HTTP error status a failure came with. */
const statusOf = (error: Error): number | undefined => {
  if (error._tag === "RpcError") return error.http?.status;
  return error.reason._tag === "HttpStatus" ? error.reason.status : undefined;
};

/** What a node answers with a code that says nothing of the request. The HTTP status says more. */
const vague: ReadonlySet<string> = new Set([
  "InternalError",
  "InvalidInput",
  "ResourceUnavailable",
  "Unknown",
]);

/**
 * Whether an HTTP 5xx is what a failure is about. JSON-RPC over HTTP gives 500 to errors of the
 * request too: one whose code names what is wrong is an answer.
 */
export const isServerError = (error: Error): boolean =>
  (statusOf(error) ?? 0) >= 500 &&
  (error._tag === "TransportError" || vague.has(error.reason._tag));

/** Whether a node is over its rate. It did not run the request, whatever it was. */
export const isRateLimited = (error: Error): boolean =>
  error._tag === "RpcError" ? error.reason._tag === "RateLimited" : statusOf(error) === 429;

/**
 * Whether the server in front of the node refuses the request whatever it asks for: a smaller
 * one would be refused too, and would only be one more.
 */
export const refusesAll = (error: Error): boolean => {
  if (error.reason._tag === "ExecutionReverted") return false;
  const status = statusOf(error);
  return isRateLimited(error) || status === 401 || status === 403 || isServerError(error);
};

/**
 * Whether a node certainly did not take a request, whatever it asks for: it was not written, or it
 * was refused at the door. After any other failure it may have been signed or sent.
 */
export const isUntaken = (error: Error): boolean => {
  const { reason } = error;
  // asked its chain first, and sent nothing
  if (reason._tag === "WrongChain") return true;
  if (reason._tag === "Unreachable") return reason.unsent === true;
  if (reason._tag === "MethodNotFound" || reason._tag === "MethodNotSupported") return true;
  const status = statusOf(error);
  return isRateLimited(error) || status === 401 || status === 403;
};

/** Whether the node has the transaction, and waited for its block in vain (EIP-7966). */
export const isTaken = (error: Error): boolean =>
  error._tag === "RpcError" && error.reason._tag === "TransactionNotMinedInTime";

/** Whether the connection of a socket went, or could not be made. */
export const isGone = (error: Error): boolean =>
  error._tag === "TransportError" &&
  (error.reason._tag === "ConnectionLost" || error.reason._tag === "Unreachable");

/**
 * Tells whether the same request may be answered in a moment, by the same node: the default `while`
 * of `Transport.Retries`.
 *
 * ```text
 * yes   the node is over its rate, by its HTTP status, its code or its words
 *       it was not reached, or the connection was lost: Unreachable, ConnectionLost
 *       HTTP 429, any 5xx but 501, and a 408 that is no answer of JSON-RPC
 * no    any other answer of the node, a revert first
 *       no answer in time: the node may still be working on it
 *       a transport on another chain, or whose layer was released
 *       a failure that is no `Transport.Error`, such as one of a signer
 * ```
 */
export const isTransient = (failure: { readonly _tag: string }): boolean => {
  if (failure._tag !== "RpcError" && failure._tag !== "TransportError") return false;
  const error = failure as Error;
  if (isRateLimited(error) || isGone(error)) return true;
  const status = statusOf(error);
  // a node that says why with a 408 ran out of the time it gives a call: it would again
  if (status === 408) return error._tag === "TransportError";
  return isServerError(error) && status !== 501;
};
