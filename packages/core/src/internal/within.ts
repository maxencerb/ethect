/**
 * An answer that is read up to a size, and no further. A server may never end one, and an answer
 * that is not read is not kept.
 */
import { Effect, Option, Stream } from "effect";
import { DecodeError, HttpClientError } from "effect/http/HttpClientError";
import { type HttpClientResponse, toWeb } from "effect/http/HttpClientResponse";

/** How many bytes may still be read. Several answers may share one. */
export interface Allowance {
  left: number;
}

/** The pieces of a body as one text, which is `undefined` once they are more than what is left. */
const joining = (allowance: Allowance) => {
  const decoder = new TextDecoder();
  let text = "";
  let fits = true;
  return {
    /** Whether there is room for this piece, which is then kept. */
    takes: (piece: Uint8Array): boolean => {
      allowance.left -= piece.length;
      fits = allowance.left >= 0;
      if (fits) text += decoder.decode(piece, { stream: true });
      return fits;
    },
    text: () => (fits ? text + decoder.decode() : undefined),
  };
};

/** Lets go of a body: its request is aborted. */
const cancel = (reader: ReadableStreamDefaultReader) => void reader.cancel().catch(() => {});

/**
 * What `fetch` answered is read as it is. Read as a stream of Effect, a balance over HTTP takes 1.8
 * times as long.
 */
const ofWeb = async (
  body: ReadableStream<Uint8Array>,
  allowance: Allowance,
  signal: AbortSignal,
) => {
  const reader = body.getReader();
  signal.addEventListener("abort", () => cancel(reader));
  const joined = joining(allowance);
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (joined.takes(value)) continue;
    cancel(reader);
    break;
  }
  return joined.text();
};

/**
 * The body of an answer as text. `undefined` when it is longer than `allowance`: the rest is not
 * read, and the request is aborted. They are counted as they come, since a header says the length of
 * what was sent, which may be compressed.
 */
export const textWithin = (
  response: HttpClientResponse,
  allowance: Allowance,
): Effect.Effect<string | undefined, HttpClientError> => {
  if (allowance.left === Infinity) return response.text;
  const web = Option.getOrUndefined(toWeb(response));
  if (web === undefined) {
    return Effect.suspend(() => {
      const joined = joining(allowance);
      return response.stream.pipe(
        Stream.takeWhile(joined.takes),
        Stream.runDrain,
        Effect.map(joined.text),
      );
    });
  }
  const { body } = web;
  if (body === null) return Effect.succeed("");
  return Effect.tryPromise({
    try: (signal) => ofWeb(body, allowance, signal),
    catch: (cause) =>
      new HttpClientError({
        reason: new DecodeError({ request: response.request, response, cause }),
      }),
  });
};
