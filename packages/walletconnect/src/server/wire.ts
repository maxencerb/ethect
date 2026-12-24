/**
 * What there is under a WebSocket, and Effect's sockets do not show: the connection a request came
 * by. Node has it on the request. Another platform may not, and the relay does without it there.
 */
import { Effect } from "effect";
import type { HttpServerRequest } from "effect/http/HttpServerRequest";
import type { Socket } from "node:net";

/** The wire of a request. */
export interface Wire {
  /** How much waits in its memory for the client to read it, in bytes. 0 where nothing says it. */
  readonly behind: () => number;
  /**
   * Ends it, once the client was told why. A WebSocket reads on for 30 seconds after it was closed,
   * for the client to say goodbye, and takes all that comes meanwhile. Here nothing more is read,
   * and what is left of the connection is gone two seconds later: long enough for a client to read
   * why.
   */
  readonly hangUp: Effect.Effect<void>;
}

const LINGER = "2 seconds";

export const of = ({ source }: HttpServerRequest): Wire => {
  const { socket } = source as { readonly socket?: Socket };
  if (typeof socket?.destroy !== "function") return { behind: () => 0, hangUp: Effect.void };
  // what reads the WebSocket may resume it by itself, after a goodbye for one: it is paused again
  // then
  const deaf = () => void socket.pause();
  return {
    behind: () => socket.writableLength,
    hangUp: Effect.callback<void>((resume) => {
      socket.on("resume", deaf);
      socket.once("close", () => resume(Effect.void));
      deaf();
      // what was written goes out first: the client reads the end after it, and need not wait
      socket.end();
    }).pipe(
      Effect.timeoutOrElse({ duration: LINGER, orElse: () => Effect.void }),
      Effect.ensuring(Effect.sync(() => socket.destroy())),
    ),
  };
};
