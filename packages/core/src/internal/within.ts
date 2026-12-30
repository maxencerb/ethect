/**
 * An answer that is read up to a size, and no further. A server may never end one, and an answer
 * that is not read is not kept.
 */
import { Channel, Effect, Option } from "effect";
import { DecodeError, HttpClientError } from "effect/http/HttpClientError";
import { type HttpClientResponse, toWeb } from "effect/http/HttpClientResponse";

/** How many bytes may still be read. Several answers may share one. */
export interface Allowance {
  left: number;
}

/** The pieces of a body as one text, which is `undefined` once they are more than what is left. */
const joining = (allowance: Allowance) => {
  const decoder = new TextDecoder();
  let text: string | undefined = "";
  return {
    /** Whether there is room for this piece, which is then kept. No other is given after one that has none. */
    takes: (piece: Uint8Array): boolean => {
      allowance.left -= piece.length;
      text = allowance.left < 0 ? undefined : text + decoder.decode(piece, { stream: true });
      return text !== undefined;
    },
    text: () => (text === undefined ? undefined : text + decoder.decode()),
  };
};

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
  // lets go of the body: its request is aborted
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel);
  const joined = joining(allowance);
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (joined.takes(value)) continue;
    cancel();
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
  const web = Option.getOrUndefined(toWeb(response));
  if (web === undefined) {
    // A client that is not `fetch`, such as the one of Node. Its stream is read by the channel it
    // is made of: the module `Stream` would ship with every program that names a node over HTTP.
    return Effect.suspend(() => {
      const joined = joining(allowance);
      const read = Channel.runForEachWhile(response.stream.channel, (pieces) =>
        Effect.sync(() => pieces.every(joined.takes)),
      );
      return Effect.map(read, joined.text);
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
