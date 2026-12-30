/**
 * A relay of your own: for tests, for development with no network, and for an app and a wallet that
 * are both yours. It is what `Relay.webSocket` and the official SDK speak to, as a route of an
 * `HttpRouter`. It passes on messages it cannot read, and keeps those of a side that is away, in the
 * memory of one process.
 *
 * It takes every client by default, within its limits. Open to the public, it has to count the
 * connections of an address, in `allow` or in front of it.
 */
import { Cause, Clock, Effect, Layer, Result } from "effect";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Socket from "effect/socket/Socket";
import { UNWANTED } from "../relay/bounds.ts";
import * as Access from "./access.ts";
import * as Connection from "./connection.ts";
import * as Exchange from "./exchange.ts";
import { complete, type Limits } from "./limits.ts";
import { seconds } from "../protocol/seconds.ts";
import * as Wire from "./wire.ts";

export type { Limits } from "./limits.ts";

/** A client that asks to connect. */
export interface Client {
  /** Its `did:key`, which its token proves: the same one each time it comes back. */
  readonly id: string;
  /** What it says of itself: nothing proves these two. */
  readonly projectId: string | undefined;
  readonly origin: string | undefined;
}

/** Where the relay is served, who may connect, and how much it holds. */
export interface Options {
  /** Where it is served. Default `"/"`. */
  readonly path?: `/${string}`;
  /**
   * The address clients use, `"wss://relay.example.com"`: a token for any other is refused. Without
   * it, the relay is for this machine: it only takes clients that call `localhost`, `127.0.0.1` or
   * `[::1]`. A client says itself which address it calls, so serve it on `127.0.0.1` too: that is
   * what keeps the others out.
   */
  readonly url?: `ws://${string}` | `wss://${string}`;
  /**
   * Whether a client may connect. Default: all of them. The request is in its context, for the
   * address it comes from. A client is refused when this fails, or does not answer in ten seconds.
   */
  readonly allow?: (
    client: Client,
  ) => Effect.Effect<boolean, never, HttpServerRequest.HttpServerRequest>;
  /** How much the relay takes and keeps. Each has a default. */
  readonly limits?: Limits;
}

/** Said of an `allow` that failed: the client may come back, since nobody said no to it. */
const undecided: Access.Refusal = {
  status: 500,
  code: 1011,
  message: "This relay cannot say whether the client is allowed",
};

/** Said when there are too many sockets already: in all, or of one client. */
const full = (message: string): Access.Refusal => ({ status: 503, code: 1013, message });

/** Tells a client why it is refused, as the answer of its request or as the close of a socket. */
const refuse = Effect.fnUntraced(function* (
  request: HttpServerRequest.HttpServerRequest,
  { code, message, status }: Access.Refusal,
  byClose: boolean,
) {
  yield* Effect.logDebug(`A client was refused: ${message}`);
  if (!byClose) return HttpServerResponse.jsonUnsafe({ error: message }, { status });
  const socket = yield* request.upgrade;
  const { write } = yield* socket.writer;
  yield* socket.reader;
  if (code !== undefined) {
    yield* write(new Socket.CloseEvent(code, message));
  } else {
    const error = { code: UNWANTED, message };
    yield* write(JSON.stringify({ id: 0, jsonrpc: "2.0", error }));
    yield* write(new Socket.CloseEvent(UNWANTED, message));
  }
  yield* Wire.of(request).hangUp;
  return HttpServerResponse.empty();
});

/**
 * A relay, as a route of the `HttpRouter` in context: for tests, and for an app and a wallet that
 * are both yours. Without a `url` it is for this machine: it only takes clients that call
 * `localhost`, and serving it on `127.0.0.1` keeps the others out. What waits is in the memory of this
 * process: a restart forgets it, and the clients come back by themselves.
 */
export const layer = ({
  allow = () => Effect.succeed(true),
  limits: given,
  path = "/",
  url,
}: Options = {}): Layer.Layer<never, never, HttpRouter.HttpRouter> =>
  Effect.gen(function* () {
    const limits = complete(given);
    const exchange = Exchange.make(limits);
    const waiting: Connection.Waiting = { total: 0 };
    /** How many sockets there are, and how many each client has. */
    let sockets = 0;
    const socketsOf = new Map<string, number>();
    const opened = (id: string, more: 1 | -1) =>
      Effect.sync(() => {
        sockets += more;
        const now = (socketsOf.get(id) ?? 0) + more;
        if (now === 0) socketsOf.delete(id);
        else socketsOf.set(id, now);
      });
    const roomFor = (id: string): Result.Result<string, Access.Refusal> => {
      if (sockets >= limits.sockets)
        return Result.fail(full("This relay is full: try again later"));
      return (socketsOf.get(id) ?? 0) >= limits.socketsPerClient
        ? Result.fail(full("This client has too many sockets here: close one, and try again"))
        : Result.succeed(id);
    };
    yield* Effect.flatMap(Clock.currentTimeMillis, (now) =>
      Effect.sync(() => exchange.sweep(now)),
    ).pipe(Effect.delay("1 minute"), Effect.forever, Effect.forkScoped);

    /** Whether it was said that this relay has no address. Once is enough. */
    let isWarned = false;

    /** The id of a client that may connect, or why it may not. */
    const admitted = Effect.fnUntraced(function* (query: URLSearchParams, origin?: string) {
      const now = yield* seconds;
      const read = Access.read(query.get("auth"), now, url, limits.tokenLife);
      if (Result.isFailure(read)) {
        if (read.failure === Access.elsewhere && url === undefined && !isWarned) {
          isWarned = true;
          yield* Effect.logWarning(
            'This relay was given no `url`, so it only takes clients that call `localhost`. Give it the address clients use: `url: "wss://…"`',
          );
        }
        return read;
      }
      const id = read.success;
      const projectId = query.get("projectId") ?? undefined;
      const isAllowed = yield* Effect.suspend(() => allow({ id, projectId, origin })).pipe(
        Effect.timeoutOrElse({
          duration: "10 seconds",
          orElse: () => Effect.die(new Error("`allow` did not answer in 10 seconds")),
        }),
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.as(
              Effect.logError("A client was refused, because `allow` failed", cause),
              undefined,
            ),
        ),
      );
      if (isAllowed === undefined) return Result.fail(undecided);
      return isAllowed
        ? read
        : Result.fail<Access.Refusal>({ status: 403, message: "This client is not allowed" });
    });

    const connected = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const query = new URLSearchParams(request.url.split("?")[1]);
      const client = Result.flatMap(yield* admitted(query, request.headers["origin"]), roomFor);
      if (Result.isFailure(client)) {
        return yield* refuse(request, client.failure, query.get("useOnCloseEvent") === "true");
      }
      const id = client.success;
      yield* Effect.acquireRelease(opened(id, 1), () => opened(id, -1));
      const socket = yield* request.upgrade;
      const wire = Wire.of(request);
      yield* Connection.serve({ client: id, exchange, limits, socket, waiting, wire });
      return HttpServerResponse.empty();
    }).pipe(
      Effect.scoped,
      // no upgrade was asked for, or the client is gone before the end of it
      Effect.catch(() =>
        Effect.succeed(
          HttpServerResponse.text("This is a WalletConnect relay: open a WebSocket", {
            status: 426,
          }),
        ),
      ),
      // the address of a request has its token
      HttpMiddleware.withLoggerDisabled,
    );
    return HttpRouter.add("GET", path, connected);
  }).pipe(Layer.unwrap);
