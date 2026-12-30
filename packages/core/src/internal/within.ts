/**
 * An answer that is read up to a size, and no further. A server may never end one, and an answer
 * that is not read is not kept.
 */
import { Effect, Option, Stream } from "effect";
import { DecodeError, HttpClientError } from "effect/http/HttpClientError";
import { type HttpClientResponse, toWeb } from "effect/http/HttpClientResponse";

/** The pieces of a body as one text, which is `undefined` once they are more than `most` bytes. */
const joining = (most: number) => {
  const decoder = new TextDecoder();
  let text = "";
  let left = most;
  return {
    /** Whether there is room for this piece, which is then kept. */
    takes: (piece: Uint8Array): boolean => {
      left -= piece.length;
      if (left < 0) return false;
      text += decoder.decode(piece, { stream: true });
      return true;
    },
    text: () => (left < 0 ? undefined : text + decoder.decode()),
  };
};

/** Lets go of a body: its request is aborted. */
const cancel = (reader: ReadableStreamDefaultReader) => void reader.cancel().catch(() => {});

/** What `fetch` answered is read as it is: a stream of Effect takes a fifth more for a small answer. */
const ofWeb = async (body: ReadableStream<Uint8Array>, most: number, signal: AbortSignal) => {
  const reader = body.getReader();
  signal.addEventListener("abort", () => cancel(reader));
  const joined = joining(most);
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
 * The body of an answer as text. `undefined` when it is longer than `most` bytes: the rest is not
 * read, and the request is aborted. They are counted as they come, since a header says the length of
 * what was sent, which may be compressed.
 */
export const textWithin = (
  response: HttpClientResponse,
  most: number,
): Effect.Effect<string | undefined, HttpClientError> => {
  if (most === Infinity) return response.text;
  const web = Option.getOrUndefined(toWeb(response));
  if (web === undefined) {
    return Effect.suspend(() => {
      const joined = joining(most);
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
    try: (signal) => ofWeb(body, most, signal),
    catch: (cause) =>
      new HttpClientError({
        reason: new DecodeError({ request: response.request, response, cause }),
      }),
  });
};
