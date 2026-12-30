/**
 * A WebSocket, as two effects. Effect's own `Socket` is not used here: it brings
 * the schemas of its errors, and 3 kB of an app that has a use for none of them.
 */
import { Cause, Deferred, Effect, Exit, Queue, type Scope } from "effect";
import type { WebSocketLike } from "effect/socket/Socket";
import { visible } from "../protocol/visible.ts";

/** How a socket ended. Without a code, it failed or did not open in time. */
export interface End {
  readonly why: string;
  readonly code?: number;
  readonly reason?: string;
}

export interface Opened {
  /** What came since the last time, in order. It fails with the end, once all was read. */
  readonly pull: Effect.Effect<ReadonlyArray<string>, End>;
  /** What is written to a socket that is closing is lost, and nothing says so. */
  readonly write: (text: string) => Effect.Effect<void>;
}

const text = (data: unknown): string =>
  typeof data === "string" ? data : new TextDecoder().decode(data as ArrayBuffer);

/** Makes a socket, and waits for it to open. It is closed with the scope. */
export const open = (make: () => WebSocketLike): Effect.Effect<Opened, End, Scope.Scope> =>
  Effect.gen(function* () {
    const said = yield* Queue.unbounded<string, End>();
    const opened = yield* Deferred.make<void, End>();
    const socket = yield* Effect.acquireRelease(
      Effect.try({
        // the constructor of a socket throws on a URL it cannot use
        try: make,
        catch: (): End => ({ why: "no socket can be opened at this URL" }),
      }),
      (socket) => Effect.sync(() => socket.close(1000)),
    );
    if ("binaryType" in socket) socket.binaryType = "arraybuffer";
    const end = (how: End) => {
      Deferred.doneUnsafe(opened, Exit.fail(how));
      Queue.failCauseUnsafe(said, Cause.fail(how));
    };
    // They stay for as long as the socket: one that fails with nobody to hear it stops a program.
    socket.addEventListener("open", () => Deferred.doneUnsafe(opened, Exit.void));
    socket.addEventListener("message", ({ data }) => Queue.offerUnsafe(said, text(data)));
    socket.addEventListener("error", () => end({ why: "the socket failed" }));
    socket.addEventListener("close", ({ code = 1006, reason = "" }) =>
      end({ why: `the socket closed with code ${code}`, code, reason: visible(reason) }),
    );
    yield* Effect.timeoutOrElse(Deferred.await(opened), {
      duration: "10 seconds",
      orElse: () => Effect.fail<End>({ why: "the socket did not open in time" }),
    });
    return {
      pull: Queue.takeAll(said),
      write: (text) => Effect.ignore(Effect.try(() => socket.send(text))),
    };
  });
