import { Cause, Effect, Latch, Layer, Queue } from "effect";
import { Socket } from "effect/socket";

type Frame = string | Uint8Array;

const closed = new Socket.SocketError({
  reason: new Socket.SocketCloseError({ code: 1006 }),
});
const refused = new Socket.SocketError({
  reason: new Socket.SocketOpenError({ kind: "Unknown", cause: new Error("ECONNREFUSED") }),
});

/** A scripted node at the other end of a `Socket`. */
export interface MockSocket {
  readonly layer: Layer.Layer<Socket.Socket>;
  /** Every message the client sent, in order. */
  readonly sent: ReadonlyArray<any>;
  /** How many connections were opened. */
  readonly connections: () => number;
  /** Sends a JSON message to the client, newline-terminated as on an IPC socket. */
  readonly push: (message: unknown) => void;
  /** Sends raw text to the client. */
  readonly pushText: (text: string) => void;
  /** Closes the connection, as a node going away does. */
  readonly drop: (why?: Socket.SocketError) => void;
  /** Ends the connection with a defect, as a socket with a bug does. */
  readonly breaks: (defect: unknown) => void;
  /** Whether new connections are accepted; a refused one fails to open. */
  reachable: boolean;
  /** Whether connections are closed as soon as they open, as for a bad API key. */
  closesOnOpen: boolean;
  /** What opening a connection dies with, as a socket given a URL it cannot use does. */
  broken: unknown;
}

/**
 * A socket whose other end answers each message with what `respond` returns
 * for it (`undefined` for no answer).
 */
export const make = (respond: (message: any, node: MockSocket) => unknown = () => undefined) => {
  const sent: Array<any> = [];
  const connected = Latch.makeUnsafe(false);
  let incoming: Queue.Queue<Frame, Socket.SocketError> | undefined;
  let connections = 0;

  const end = (why: Cause.Cause<Socket.SocketError>) => {
    if (incoming === undefined) return;
    Queue.failCauseUnsafe(incoming, why);
    incoming = undefined;
    connected.closeUnsafe();
  };

  const node: MockSocket = {
    sent,
    reachable: true,
    closesOnOpen: false,
    broken: undefined,
    connections: () => connections,
    pushText: (text) => {
      if (incoming !== undefined) Queue.offerUnsafe(incoming, text);
    },
    push: (message) => node.pushText(`${JSON.stringify(message)}\n`),
    drop: (why = closed) => end(Cause.fail(why)),
    breaks: (defect) => end(Cause.die(defect)),
    layer: Layer.succeed(Socket.Socket)(
      Socket.make({
        reader: Effect.gen(function* () {
          if (node.broken !== undefined) return yield* Effect.die(node.broken);
          if (!node.reachable) return yield* Effect.fail(refused);
          const queue = yield* Queue.unbounded<Frame, Socket.SocketError>();
          yield* Effect.addFinalizer(() => Effect.sync(() => incoming === queue && node.drop()));
          incoming = queue;
          connections++;
          connected.openUnsafe();
          if (node.closesOnOpen) node.drop();
          return { pull: Queue.takeAll(queue), upgrade: Socket.SocketUpgradeError.unsupported };
        }),
        writer: Effect.succeed({
          write: (chunk) =>
            connected.whenOpen(
              Effect.sync(() => {
                const message = JSON.parse(chunk as string);
                sent.push(message);
                const answer = respond(message, node);
                if (answer !== undefined) node.push(answer);
              }),
            ),
          writeAll: () => Effect.die("unused"),
        }),
      }),
    ),
  };
  return node;
};
