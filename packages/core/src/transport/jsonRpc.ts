/**
 * The JSON-RPC 2.0 envelope, as plain as strict nodes require: a request is
 * `jsonrpc`, `id`, `method` and `params`, and nothing else.
 */
import { Effect, Exit, Predicate, Schema } from "effect";
import * as RpcError from "../errors/RpcError.ts";
import { TransportError } from "../errors/TransportError.ts";
import { quoted } from "../internal/quoted.ts";
import { toJson } from "../internal/untyped.ts";
import type { Params } from "./Transport.ts";

// Declared in the file of its module, `Transport`.
export type { Params } from "./Transport.ts";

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

const isWire = Schema.is(RpcError.Wire);

/**
 * Reads one message, already parsed. `http` is the HTTP error status it came with, if any. The
 * envelope is three fields, looked at by hand: this is on the way of every answer.
 */
export const read = (message: unknown, http?: RpcError.Http): Message => {
  if (!Predicate.isObject(message)) return { _tag: "Unreadable", id: undefined };
  const { error, id, method, params, result } = message as { readonly [field: string]: unknown };
  // The error for a request the node could not read comes with a `null` id, or none.
  if (error !== undefined && isWire(error)) {
    return { _tag: "Answer", id, outcome: Exit.fail(RpcError.fromWire(error, http)) };
  }
  // An error that cannot be read says all the same that the result beside it is none.
  if (!error && "id" in message && "result" in message) {
    return { _tag: "Answer", id, outcome: Exit.succeed(result) };
  }
  // `eth_subscription`, or a namespace's own.
  if (Predicate.isString(method) && Predicate.isObject(params)) {
    const { subscription } = params as { readonly subscription?: unknown };
    if (Predicate.isString(subscription) && "result" in params) {
      return { _tag: "Notification", subscription, result: params.result };
    }
  }
  return { _tag: "Unreadable", id };
};

/**
 * An id as text, to find its call: a node may echo a number as a string. No call has one that is
 * anything else, of which a text cannot always be made.
 */
export const keyOf = (id: unknown): string =>
  typeof id === "string" || typeof id === "number" ? String(id) : "";

/** How much of an answer that cannot be read is said. */
const shown = 100;

/**
 * Where the title of a page is looked for: its start. In a long one made for it, the search would
 * hold the thread for seconds.
 */
const head = 1024;

/**
 * What an answer starts with, on one line, with no character that a terminal obeys. A page of HTML
 * is said by its title.
 */
export const startOf = (body: unknown): string => {
  const said = typeof body === "string" ? body : JSON.stringify(toJson(body));
  const title = /^\s*<[^]*?<title[^>]*>([^<]+)/i.exec(said.slice(0, head))?.[1];
  const line = (title ?? said)
    .slice(0, 4 * shown)
    .replace(/\s+/g, " ")
    .trim();
  const start = quoted(line, shown);
  return title === undefined ? start : `a web page, "${start}"`;
};

/** What an answer that cannot be read is. */
const unreadable = (body: unknown): string => {
  const start = startOf(body);
  return start === ""
    ? "The answer is empty, and not JSON-RPC"
    : `The answer is not valid JSON-RPC: ${start}`;
};

/** The failure of an answer that is not what JSON-RPC allows there. */
export const malformed = (body: unknown, cause?: unknown): TransportError =>
  new TransportError({
    reason: { _tag: "MalformedResponse", body },
    message: unreadable(body),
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

/** Parses incoming text as JSON. */
export const parse = (text: string): Effect.Effect<unknown, TransportError> =>
  Effect.try({
    try: () => JSON.parse(text) as unknown,
    catch: (cause) => malformed(text, cause),
  });

const decodeSubscriptionId = Schema.decodeUnknownEffect(Schema.String);

/** The id a node answers `eth_subscribe` with. */
export const subscriptionId = (result: unknown): Effect.Effect<string, TransportError> =>
  Effect.mapError(decodeSubscriptionId(result), (cause) => malformed(result, cause));
