/**
 * The JSON-RPC 2.0 envelope, as plain as strict nodes require: a request is
 * `jsonrpc`, `id`, `method` and `params`, and nothing else.
 */
import { Effect, Exit, Option, Predicate, Schema } from "effect";
import * as RpcError from "../errors/RpcError.ts";
import { TransportError } from "../errors/TransportError.ts";
import { optional } from "../internal/schema.ts";

/** The `params` of a request: positional, or by name for the few methods that want an object. */
export type Params = ReadonlyArray<unknown> | { readonly [name: string]: unknown };

/** A request, ready to be serialized. */
export interface Request {
  readonly jsonrpc: "2.0";
  readonly id: number;
  readonly method: string;
  readonly params: Params;
}

/** Builds a request. */
export const request = (id: number, method: string, params: Params): Request => ({
  jsonrpc: "2.0",
  id,
  method,
  params,
});

/** What a call ends with: its result, the node's error, or the failure to get either. */
export type Outcome = Exit.Exit<unknown, RpcError.RpcError | TransportError>;

/**
 * What a node sends: the answer to a request, an item pushed for a
 * subscription, or something that is not JSON-RPC. `id` is the request a
 * message is about, as far as it says.
 */
export type Message =
  | { readonly _tag: "Answer"; readonly id: unknown; readonly outcome: Outcome }
  | { readonly _tag: "Notification"; readonly subscription: string; readonly result: unknown }
  | { readonly _tag: "Unreadable"; readonly id: unknown };

const Envelope = Schema.Union([
  // The error for a request the node could not read comes with a `null` id, or none.
  Schema.Struct({ id: optional(Schema.Unknown), error: RpcError.Wire }),
  Schema.Struct({ id: Schema.Unknown, result: Schema.Unknown }),
  // `eth_subscription`, or a namespace's own.
  Schema.Struct({
    method: Schema.String,
    params: Schema.Struct({ subscription: Schema.String, result: Schema.Unknown }),
  }),
]);
const decodeEnvelope = Schema.decodeUnknownOption(Envelope);

/** Reads one message, already parsed. */
export const read = (message: unknown): Message =>
  Option.match(decodeEnvelope(message), {
    onNone: () => ({
      _tag: "Unreadable",
      id: Predicate.hasProperty(message, "id") ? message.id : undefined,
    }),
    onSome: (envelope): Message => {
      if ("params" in envelope) return { _tag: "Notification", ...envelope.params };
      const outcome =
        "error" in envelope
          ? Exit.fail(RpcError.fromWire(envelope.error))
          : Exit.succeed(envelope.result);
      return { _tag: "Answer", id: envelope.id, outcome };
    },
  });

/** The failure of an answer that is not what JSON-RPC allows there. */
export const malformed = (body: unknown, cause?: unknown): TransportError =>
  new TransportError({
    reason: { _tag: "MalformedResponse", body },
    message: "The answer is not valid JSON-RPC",
    cause,
  });

/** Serializes an outgoing message. */
export const stringify = (message: unknown): Effect.Effect<string, TransportError> =>
  Effect.try({
    try: () => JSON.stringify(message),
    catch: (cause) =>
      new TransportError({
        reason: { _tag: "Unserializable" },
        message: "The request cannot be written as JSON",
        cause,
      }),
  });

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

/** Parses incoming text as JSON. */
export const parse = (text: string): Effect.Effect<unknown, TransportError> =>
  Effect.mapError(decodeJson(text), (cause) => malformed(text, cause));

const decodeSubscriptionId = Schema.decodeUnknownEffect(Schema.String);

/** The id a node answers `eth_subscribe` with. */
export const subscriptionId = (result: unknown): Effect.Effect<string, TransportError> =>
  Effect.mapError(decodeSubscriptionId(result), (cause) => malformed(result, cause));
