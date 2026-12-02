/**
 * A call that produced no JSON-RPC answer: the node could not be reached, the
 * connection dropped, or what came back was not JSON-RPC.
 */
import { Schema } from "effect";
import { AnyJson, Local } from "../internal/untyped.ts";

/**
 * Why no answer came back.
 *
 * - `Unreachable`: no connection could be made, or the request could not be sent.
 * - `HttpStatus`: the server answered with a non-2xx status.
 * - `ConnectionLost`: the socket closed while the call was in flight.
 * - `MalformedResponse`: the answer is not valid JSON-RPC, or is missing.
 * - `Unserializable`: the request cannot be written as JSON, so nothing was sent.
 */
export type Reason =
  | { readonly _tag: "Unreachable" }
  | { readonly _tag: "HttpStatus"; readonly status: number; readonly body: string }
  | { readonly _tag: "ConnectionLost" }
  | { readonly _tag: "MalformedResponse"; readonly body: unknown }
  | { readonly _tag: "Unserializable" };

/** A reason as it is written: the body of a malformed answer as JSON. */
type ReasonEncoded =
  | Exclude<Reason, { readonly _tag: "MalformedResponse" }>
  | { readonly _tag: "MalformedResponse"; readonly body: Schema.Json };

const ReasonSchema: Schema.Codec<Reason, ReasonEncoded> = Schema.Union([
  Schema.TaggedStruct("Unreachable", {}),
  Schema.TaggedStruct("HttpStatus", { status: Schema.Number, body: Schema.String }),
  Schema.TaggedStruct("ConnectionLost", {}),
  Schema.TaggedStruct("MalformedResponse", { body: AnyJson }),
  Schema.TaggedStruct("Unserializable", {}),
]);

/**
 * A transport failure, for `Effect.catchReason("TransportError", …)`.
 *
 * The class is its Schema. Its `cause` is never written: it is the HTTP client's or the
 * socket's own error, which may hold the URL.
 */
export class TransportError extends Schema.TaggedError<TransportError>()("TransportError", {
  reason: ReasonSchema,
  message: Schema.String,
  cause: Local,
}) {
  /** Checks nothing: with fields of their types, `new` never throws. */
  constructor(
    fields: { readonly reason: Reason; readonly message: string; readonly cause?: unknown },
    options?: Schema.MakeOptions,
  ) {
    super(fields, { ...options, disableChecks: true });
  }
}
