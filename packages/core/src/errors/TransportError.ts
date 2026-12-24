/**
 * A call that produced no JSON-RPC answer: the node could not be reached, the
 * connection dropped, or what came back was not JSON-RPC. The same for a server
 * an offchain lookup asks (`Call.ccipRead`).
 */
import { Data } from "effect";

/**
 * Why no answer came back.
 *
 * - `Unreachable`: no connection could be made, or the request could not be sent.
 * - `HttpStatus`: the server answered with a non-2xx status.
 * - `ConnectionLost`: the socket closed while the call was in flight.
 * - `MalformedResponse`: the answer is not valid JSON-RPC, or is missing. For an
 *   offchain lookup: it is not hex, or the lookup is not one to follow.
 * - `Unserializable`: the request cannot be written as JSON, so nothing was sent.
 */
export type Reason =
  | { readonly _tag: "Unreachable" }
  | { readonly _tag: "HttpStatus"; readonly status: number; readonly body: string }
  | { readonly _tag: "ConnectionLost" }
  | { readonly _tag: "MalformedResponse"; readonly body: unknown }
  | { readonly _tag: "Unserializable" };

/**
 * A transport failure, for `Effect.catchReason("TransportError", …)`.
 *
 * It is no Schema: `Err.schema(TransportError)` is its Schema. Its `cause` is never written:
 * it is the HTTP client's or the socket's own error, which may hold the URL. `new` checks
 * nothing, and never throws.
 */
export class TransportError extends Data.TaggedError("TransportError")<{
  readonly reason: Reason;
  readonly message: string;
  readonly cause?: unknown;
}> {}
