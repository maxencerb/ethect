/**
 * A call that produced no JSON-RPC answer: the node could not be reached, the
 * connection dropped, or what came back was not JSON-RPC. The same for a server
 * an offchain lookup asks (`Call.ccipRead`).
 */
import { Data, type Duration } from "effect";

/**
 * Why no answer came back.
 *
 * - `Unreachable`: no connection could be made. Over HTTP, also one that was cut before the end of
 *   the answer: the node may have read the request. `unsent` is there when it certainly did not: a
 *   socket knows that it has no connection.
 * - `HttpStatus`: the server answered with a non-2xx status. `retryAfter` is how long it asks to
 *   wait, when it says so. A redirect is one: it has no `body`, and `status` is 0 in a page.
 * - `ConnectionLost`: the socket closed while the call was in flight. For a subscription: its reader
 *   was too far behind what the node pushes, and what came after is not there.
 * - `Timeout`: the node did not answer in its time. It may still run the request.
 * - `WrongChain`: the node is on chain `actual`, and the transport was given for `expected`. No
 *   answer of it is given, and nothing that sends or signs was sent to it.
 * - `Closed`: the layer the transport comes from was released. Nothing was sent, or the answer
 *   will never be read.
 * - `MalformedResponse`: the answer is not valid JSON-RPC, or is missing. For an
 *   offchain lookup: it is not hex, or the lookup is not one to follow.
 * - `Unserializable`: the request cannot be written as JSON, so nothing was sent.
 */
export type Reason =
  | { readonly _tag: "Unreachable"; readonly unsent?: true }
  | {
      readonly _tag: "HttpStatus";
      readonly status: number;
      readonly body: string;
      readonly retryAfter?: Duration.Duration;
    }
  | { readonly _tag: "ConnectionLost" }
  | { readonly _tag: "Timeout" }
  | { readonly _tag: "WrongChain"; readonly expected: number; readonly actual: number }
  | { readonly _tag: "Closed" }
  | { readonly _tag: "MalformedResponse"; readonly body: unknown }
  | { readonly _tag: "Unserializable" };

/**
 * A transport failure, for `Effect.catchReason("TransportError", …)`.
 *
 * It is no Schema: `Err.schema(TransportError)` is its Schema. Its `cause` is never written:
 * it says what the client and the system said, an internal address included. `new` checks
 * nothing, and never throws.
 */
export class TransportError extends Data.TaggedError("TransportError")<{
  readonly reason: Reason;
  readonly message: string;
  readonly cause?: unknown;
}> {}
