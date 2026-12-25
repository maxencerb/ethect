/** The relay of this package on a port of this machine, and clients that say to it what a test wants. */
import { NodeHttpServer } from "@effect/platform-node";
import { Deferred, Effect, Layer, Queue, Redacted, type Scope } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { type AddressInfo, connect, type Socket as Wire } from "node:net";
import { sign } from "../../src/relay/token.ts";
import { RelayServer } from "../../src/server.ts";

/** Serves a relay until the scope closes, and gives its address. */
export const serve = (
  options: RelayServer.Options = {},
  port = 0,
  around: Layer.Layer<never> = Layer.empty,
): Effect.Effect<string, never, Scope.Scope> =>
  Effect.map(served(options, port, around), ({ url }) => url);

/** The same, with the connections it has: what is under its sockets. */
export const served = (
  options: RelayServer.Options = {},
  port = 0,
  around: Layer.Layer<never> = Layer.empty,
): Effect.Effect<
  { readonly url: string; readonly wires: ReadonlyArray<Wire> },
  never,
  Scope.Scope
> =>
  Effect.gen(function* () {
    const server = createServer();
    const wires: Array<Wire> = [];
    server.on("connection", (wire: Wire) => wires.push(wire));
    yield* Layer.build(
      HttpRouter.serve(RelayServer.layer(options), { disableListenLog: true }).pipe(
        Layer.provide(
          NodeHttpServer.layer(() => server, {
            port,
            host: "127.0.0.1",
            // how long a client has to answer a goodbye, in milliseconds: many here do not
            websocket: { closeTimeout: 50 },
          }),
        ),
        Layer.provide(around),
      ),
    ).pipe(Effect.orDie);
    return { url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`, wires };
  });

/**
 * A client that is no WebSocket of a browser: it writes frames, does not read what comes, and says
 * goodbye when a test wants it to.
 */
export const rude = (
  url: string,
  query: Record<string, string>,
): Effect.Effect<
  {
    readonly write: (text: string) => boolean;
    /** Closes the WebSocket, and leaves the connection as it is. */
    readonly goodbye: () => void;
    readonly wire: Wire;
  },
  never,
  Scope.Scope
> =>
  Effect.gen(function* () {
    const { hostname, host, port } = new URL(url);
    const wire = yield* Effect.acquireRelease(
      Effect.sync(() => connect(Number(port), hostname)),
      (wire) => Effect.sync(() => wire.destroy()),
    );
    wire.on("error", () => {});
    wire.write(
      [
        `GET /?${new URLSearchParams(query).toString()} HTTP/1.1`,
        `Host: ${host}`,
        "Connection: Upgrade",
        "Upgrade: websocket",
        "Sec-WebSocket-Version: 13",
        `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}`,
        "\r\n",
      ].join("\r\n"),
    );
    return {
      wire,
      write: (text) => wire.write(framed(text)),
      // the code 1000, under a mask of zeros
      goodbye: () => void wire.write(Buffer.from("88820000000003e8", "hex")),
    };
  });

/** A text as one frame of a client, under a mask of zeros. */
const framed = (text: string) => {
  const body = Buffer.from(text);
  const head = Buffer.alloc(14);
  head[0] = 0x81;
  head[1] = 0xff;
  head.writeBigUInt64BE(BigInt(body.length), 2);
  return Buffer.concat([head, body]);
};

/** Who a client is: the bytes its identity is made from. */
export const seed = () => new Uint8Array(randomBytes(32));

/** The token of a client for a relay, signed `ago` seconds before now. */
export const tokenFor = (audience: string, of = seed(), ago = 0): string =>
  sign(Redacted.make(of), {
    audience,
    subject: "ab".repeat(32),
    now: Math.floor(Date.now() / 1000) - ago,
  });

export const topic = () => randomBytes(32).toString("hex");

let count = 0;
/** An id as the official SDK makes them: 19 digits, more than a number of JavaScript holds. */
export const nextId = () => `${Date.now()}${String(++count).padStart(6, "0")}`;

export const request = (method: string, params: object, id = nextId()) =>
  `{"id":${id},"jsonrpc":"2.0","method":"${method}","params":${JSON.stringify(params)}}`;

/** The id of a frame, as its digits. */
export const idOf = (text: string) => /"id":(\d+)/.exec(text)?.[1] ?? "";

/** What a relay answers with, or gives. */
export type Frame = any;

export interface Raw {
  /** Sends a text as it is. */
  readonly send: (text: string) => void;
  /** Sends a request, and waits for its answer. */
  readonly ask: (method: string, params: object) => Effect.Effect<Frame>;
  /** What came and answers no `ask`, the oldest first: a ping of the relay is left out. */
  readonly heard: Queue.Queue<string>;
  /** The message of the next frame that gives one. */
  readonly message: Effect.Effect<string>;
  /** How the relay ended the connection. */
  readonly closed: Effect.Effect<{ readonly code: number; readonly reason: string }>;
  readonly close: () => void;
}

/** Opens a socket to a relay, as one client. It says that it read what it is given, unless told not to. */
export const open = (
  url: string,
  {
    of = seed(),
    query = {},
    reads = true,
  }: {
    readonly of?: Uint8Array<ArrayBuffer>;
    readonly query?: Record<string, string>;
    readonly reads?: boolean;
  } = {},
): Effect.Effect<Raw, never, Scope.Scope> =>
  Effect.gen(function* () {
    const parameters = { auth: tokenFor(url, of), useOnCloseEvent: "true", ...query };
    const opened = yield* Deferred.make<void>();
    const closed = yield* Deferred.make<{ readonly code: number; readonly reason: string }>();
    const heard = yield* Queue.unbounded<string>();
    const waiting = new Map<string, Deferred.Deferred<Frame>>();
    const socket = yield* Effect.acquireRelease(
      Effect.sync(() => new WebSocket(`${url}/?${new URLSearchParams(parameters).toString()}`)),
      (socket) => Effect.sync(() => socket.close()),
    );
    const done = <A>(deferred: Deferred.Deferred<A>, value: A) =>
      void Deferred.doneUnsafe(deferred, Effect.succeed(value));
    socket.onopen = () => done(opened, undefined);
    socket.onerror = () => {};
    socket.onclose = ({ code, reason }) => {
      done(closed, { code, reason });
      done(opened, undefined);
    };
    socket.onmessage = ({ data }) => {
      const text = String(data);
      if (text.includes('"irn_ping"')) return;
      const asked = waiting.get(idOf(text));
      if (asked !== undefined) return done(asked, JSON.parse(text));
      if (reads && text.includes('"irn_subscription"')) {
        socket.send(`{"id":${idOf(text)},"jsonrpc":"2.0","result":true}`);
      }
      Queue.offerUnsafe(heard, text);
    };
    yield* Deferred.await(opened);
    return {
      heard,
      send: (text) => socket.send(text),
      ask: (method, params) =>
        Effect.gen(function* () {
          const id = nextId();
          const answer = yield* Deferred.make<Frame>();
          waiting.set(id, answer);
          socket.send(request(method, params, id));
          return yield* Deferred.await(answer);
        }),
      message: Effect.map(Queue.take(heard), (text) => JSON.parse(text).params.data.message),
      closed: Deferred.await(closed),
      close: () => socket.close(),
    };
  });
