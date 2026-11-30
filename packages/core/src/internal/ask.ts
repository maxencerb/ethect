import { Effect } from "effect";
import type { CodecError } from "../errors/CodecError.ts";
import { TransportError } from "../errors/TransportError.ts";
import type { Error } from "../transport/service.ts";

const unreadable = (error: CodecError): TransportError =>
  new TransportError({
    reason:
      error.on === "params"
        ? { _tag: "Unserializable" }
        : { _tag: "MalformedResponse", body: undefined },
    message: error.message,
    cause: error,
  });

/**
 * Calls a method for a function that fails with a transport's failures only.
 * Params the method's schema refuses were never sent, and a result it does not
 * read was no answer to what was asked: both are a `TransportError`, with the
 * `CodecError` as its cause.
 */
export const ask = <A, R>(
  call: Effect.Effect<A, Error | CodecError, R>,
): Effect.Effect<A, Error, R> =>
  Effect.catchTag(call, "CodecError", (error) => Effect.fail(unreadable(error)));
