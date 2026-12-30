/**
 * An answer that is read up to a size, and no further. A server may never end one, and an answer
 * that is not read is not kept.
 */
import { Effect, Stream } from "effect";
import type { HttpClientError } from "effect/http/HttpClientError";
import type { HttpClientResponse } from "effect/http/HttpClientResponse";

/** How many bytes may still be read. Several answers may share one. */
export interface Allowance {
  left: number;
}

/**
 * The body of an answer as text. `undefined` when it is longer than `allowance`: the rest is not
 * read, and the request is aborted. The bytes are counted as they come, since a header says the length
 * of what was sent, which may be compressed.
 */
export const textWithin = (
  response: HttpClientResponse,
  allowance: Allowance,
): Effect.Effect<string | undefined, HttpClientError> =>
  response.stream.pipe(
    Stream.takeWhile(({ length }) => (allowance.left -= length) >= 0),
    Stream.decodeText(),
    Stream.mkString,
    Effect.map((text) => (allowance.left < 0 ? undefined : text)),
    Effect.catchReason("HttpClientError", "EmptyBodyError", () => Effect.succeed("")),
  );
