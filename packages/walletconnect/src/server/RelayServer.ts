/**
 * A relay of your own: what `Relay.webSocket` and the official SDK speak to, as a route of an
 * `HttpRouter`. It passes on messages it cannot read, and keeps those of a side that is away.
 */
import { Clock, Duration, Effect, Layer, Result } from "effect";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Socket from "effect/socket/Socket";
import * as Access from "./access.ts";
import * as Connection from "./connection.ts";
import * as Exchange from "./exchange.ts";

/** What a relay takes, so that one client cannot use all of it. */
export interface Limits {
  /**
   * The length of a message, in characters. Default as Reown's: 399,000 for a request, and 106,496 for
   * anything else.
   */
  readonly message?: number;
  /** How long a message is kept at most, whatever it asks for. Default seven days. */
  readonly keptFor?: Duration.Input;
  /** How many messages wait in a topic. Default 100. */
  readonly messagesPerTopic?: number;
  /**
   * How much waits here in all, in characters. Default 200 million. One client may leave a twentieth
   * of it for others, and each message counts for 1,000 more than its length.
   */
  readonly size?: number;
  /** How many topics one socket follows. Default 1,000. */
  readonly topicsPerSocket?: number;
  /**
   * How many requests a second one socket may send: above, it is read more slowly. Default 50. A list
   * of topics counts for more than one, and so does a long message.
   */
  readonly requestsPerSecond?: number;
}

/** A client that asks to connect. */
export interface Client {
  /** Its `did:key`, which its token proves: the same one each time it comes back. */
  readonly id: string;
  /** What it says of itself: nothing proves these two. */
  readonly projectId: string | undefined;
  readonly origin: string | undefined;
}

export interface Options {
  /** Where it is served. Default `"/"`. */
  readonly path?: `/${string}`;
  /**
   * The address clients use, `"wss://relay.example.com"`: a token for any other is refused. Default:
   * the `Host` they ask for. Give it when a proxy changes that header.
   */
  readonly url?: string;
  /** Whether a client may connect. Default: all of them. */
  readonly allow?: (client: Client) => Effect.Effect<boolean>;
  readonly limits?: Limits;
}

const defaults: Required<Omit<Limits, "message">> = {
  keptFor: "7 days",
  messagesPerTopic: 100,
  size: 200_000_000,
  topicsPerSocket: 1000,
  requestsPerSecond: 50,
};

/** The code a client is let go with for good: another attempt would end the same way. */
const UNWANTED = 3000;

/** How much waits in the memory of a socket: Node says it of the one a request came by. */
const behindOf = ({ source }: HttpServerRequest.HttpServerRequest) => {
  const { socket } = source as { readonly socket?: { readonly writableLength?: number } };
  return () => socket?.writableLength ?? 0;
};

/**
 * A relay, as a route of the `HttpRouter` in context. What waits is in the memory of this process: a
 * restart forgets it, and the clients come back by themselves.
 */
export const layer = ({
  allow = () => Effect.succeed(true),
  limits: given,
  path = "/",
  url,
}: Options = {}): Layer.Layer<never, never, HttpRouter.HttpRouter> =>
  Effect.gen(function* () {
    const limits = { ...defaults, ...given };
    const exchange = Exchange.make({ ...limits, keptFor: Duration.toMillis(limits.keptFor) });
    yield* Effect.flatMap(Clock.currentTimeMillis, (now) =>
      Effect.sync(() => exchange.sweep(now)),
    ).pipe(Effect.delay("1 minute"), Effect.forever, Effect.forkScoped);

    const connected = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const query = new URLSearchParams(request.url.split("?")[1]);
      const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
      const { host, origin } = request.headers;
      const client = Access.read(query.get("auth"), now, { url, host });
      const projectId = query.get("projectId") ?? undefined;
      const refusal = Result.isFailure(client)
        ? client.failure
        : (yield* allow({ id: client.success, projectId, origin }))
          ? undefined
          : { status: 403, message: "This client is not allowed" };
      if (refusal !== undefined) yield* Effect.logDebug(`A client was refused: ${refusal.message}`);
      if (refusal !== undefined && query.get("useOnCloseEvent") !== "true") {
        const { message, status } = refusal;
        return HttpServerResponse.jsonUnsafe({ error: message }, { status });
      }
      const socket = yield* request.upgrade;
      if (Result.isFailure(client) || refusal !== undefined) {
        const { message } = refusal!;
        const { write } = yield* socket.writer;
        yield* socket.reader;
        const error = { code: UNWANTED, message };
        yield* write(JSON.stringify({ id: 0, jsonrpc: "2.0", error }));
        yield* write(new Socket.CloseEvent(UNWANTED, message));
        return HttpServerResponse.empty();
      }
      const behind = behindOf(request);
      yield* Connection.serve({ behind, client: client.success, exchange, limits, socket });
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
      HttpMiddleware.withLoggerDisabled,
      Effect.interruptible,
    );
    return HttpRouter.add("GET", path, connected);
  }).pipe(Layer.unwrap);
