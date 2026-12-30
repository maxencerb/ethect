import {
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Layer,
  Stream,
  SubscriptionRef,
} from "effect";
import { identity } from "effect/Function";
import * as Socket from "effect/socket/Socket";
import { TransportError } from "../errors/TransportError.ts";
import { growing } from "../internal/growing.ts";
import { plainly } from "../internal/quoted.ts";
import { closed } from "./closed.ts";
import { MOST, tooLong } from "./most.ts";
import type { Framing } from "./framing.ts";
import * as JsonRpc from "./jsonRpc.ts";
import * as Liveness from "./liveness.ts";
import { type Error, Subscriptions, Transport } from "./service.ts";
import * as SubscriptionsOver from "./subscriptions.ts";
import { limited } from "./timeout.ts";
import type { SocketOptions as Options } from "./Transport.ts";
import { whyOf } from "./url.ts";

// Declared in the file of its module, `Transport`.
export type { SocketOptions as Options } from "./Transport.ts";

const defaultReconnect = growing(500, 5000, 1.5);

// How long a connection has to last to count as one that worked. Replacing
// those at once, and only those, bounds how fast a node that accepts
// connections and drops them can be dialled.
const settledAfter = Duration.toMillis(Duration.seconds(5));

/**
 * Where the connection stands: the one thing calls and subscriptions look at.
 *
 * - `Connecting`: an attempt is under way. Calls wait for it.
 * - `Connected`: calls go out on connection number `connection`, open `since`.
 * - `Down`: the last attempt failed and the next is scheduled. Calls fail.
 * - `Abandoned`: the schedule has ended. Calls and subscriptions fail.
 */
type State =
  | { readonly _tag: "Connecting" }
  | { readonly _tag: "Connected"; readonly connection: number; readonly since: number }
  | { readonly _tag: "Down" | "Abandoned"; readonly error: TransportError };

/** The codes a socket closes with when nobody gave one. */
const uncoded: ReadonlySet<number> = new Set([1000, 1005, 1006]);

/**
 * Why there is no connection, as far as the platform tells: a browser tells a page nothing, and
 * neither does the `WebSocket` of Node. A package such as `ws` tells the HTTP status.
 */
const whyNot = (cause: unknown): string => {
  if (!(cause instanceof Socket.SocketError)) return whyOf(cause);
  const { reason } = cause;
  switch (reason._tag) {
    case "SocketOpenError":
      if (reason.status !== undefined) return `HTTP status ${reason.status}`;
      return reason.kind === "Timeout" ? "it did not open in time" : whyOf(reason.cause);
    case "SocketCloseError":
      // what the server says as it closes, such as `1008: rate limited`
      return reason.closeReason || !uncoded.has(reason.code)
        ? `closed with ${plainly(reason.message)}`
        : "";
    default:
      return whyOf(reason.cause);
  }
};

/** Why the last connection ended, where there was one: it lasted less than `settledAfter`. */
const lately = (cause: unknown): string | undefined => {
  if (!(cause instanceof TransportError)) return undefined;
  if (cause.reason._tag !== "ConnectionLost") return cause.message;
  const why = whyNot(cause.cause);
  return `the last connection closed soon after it opened${why === "" ? "" : `, ${why}`}`;
};

/** There is no connection to `name`: a call that waited for one was not written. */
const unreachable = (name: string) => (cause: unknown) => {
  const why = lately(cause) ?? whyNot(cause);
  return new TransportError({
    reason: { _tag: "Unreachable", unsent: true },
    message: `${name} cannot be reached${
      why === ""
        ? ", and the platform does not say why: the node is down, the URL is wrong, or the server refuses it (HTTP 401, 429)"
        : `: ${why}`
    }`,
    cause,
  });
};

const connectionLost = (cause?: unknown) => {
  const why = whyNot(cause);
  return new TransportError({
    reason: { _tag: "ConnectionLost" },
    message: `The socket closed before the node answered${why === "" ? "" : `: ${why}`}`,
    cause,
  });
};

/**
 * A transport over the `Socket` in context: one connection, shared by every
 * call and subscription, reopened when it ends.
 *
 * - A call in flight when the connection ends fails with `ConnectionLost`.
 * - A call made while the node cannot be reached fails with `Unreachable`.
 * - One the node does not answer in time fails with `Timeout`, and says `name`. The wait for a
 *   connection counts.
 * - One in flight when the layer is released fails with `Closed`.
 * - Subscriptions wait for a connection, and survive losing one: each is
 *   issued again on the next.
 *
 * A subscription that waits fails with nothing, so the log says that the node is away: a warning
 * for an outage, however often it is tried, and a line for its end. An outage starts when a try to
 * connect fails, and ends with a connection that lasts. A server that closes a connection now and
 * then, and takes the next one, has none: over a week that would be hundreds of lines with nothing
 * to do about them, so they are for the level of debug. What is logged is written by `seal`, as the
 * failures are for their caller.
 */
export const layer = (
  framing: Framing,
  name: string,
  options: Options = {},
  seal: (error: Error) => Error = identity,
): Layer.Layer<Transport | Subscriptions, never, Socket.Socket> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const socket = yield* Socket.Socket;
      const scope = yield* Effect.scope;
      const writer = yield* socket.writer;
      const unreached = unreachable(name);

      const state = yield* SubscriptionRef.make<State>({ _tag: "Connecting" });
      const pending = new Map<string, Deferred.Deferred<unknown, Error>>();
      const most = options.maxAnswerBytes ?? MOST;
      const { push, listen } = SubscriptionsOver.listeners(most);
      let nextId = 0;
      let connections = 0;
      /** Since when there is no connection that lasts, and whether the log says so. */
      let outage: { readonly since: number; readonly told: boolean } | undefined;

      /** Ends the outage, once the connection that opened at `since` has lasted. */
      const lasted = (since: number) =>
        Effect.suspend(() => {
          const over = outage;
          outage = undefined;
          if (over === undefined || !over.told) return Effect.void;
          const seconds = Math.max(1, Math.round((since - over.since) / 1000));
          return Effect.logInfo(
            `${name} is connected, after ${Duration.format(Duration.seconds(seconds))}`,
          );
        }).pipe(Effect.delay(settledAfter));

      const failPending = (error: TransportError) =>
        Effect.sync(() => {
          const calls = Array.from(pending.values());
          pending.clear();
          for (const call of calls) Deferred.doneUnsafe(call, Exit.fail(error));
        });

      const complete = (id: unknown, outcome: () => JsonRpc.Outcome) =>
        Effect.suspend(() => {
          const key = JsonRpc.keyOf(id);
          const call = pending.get(key);
          if (call === undefined) return Effect.void;
          pending.delete(key);
          return Deferred.done(call, outcome());
        });

      /** Reads one message. `size` is how many characters it was written in. */
      const dispatch = (raw: unknown, size: number) => {
        const message = JsonRpc.read(raw);
        switch (message._tag) {
          case "Notification":
            return Effect.sync(() => push(message, size));
          case "Unreadable":
            return complete(message.id, () => Exit.fail(JsonRpc.malformed(raw)));
          case "Answer": {
            // The error for a request the node could not read names no
            // request: with one call waiting, that call is the one.
            const unnamed = Exit.isFailure(message.outcome) && pending.size === 1;
            return complete(
              message.id ?? (unnamed ? pending.keys().next().value : undefined),
              () => message.outcome,
            );
          }
        }
      };

      const request: Transport["Service"]["request"] = (method, params) =>
        Effect.suspend(() => {
          const current = SubscriptionRef.getUnsafe(state);
          if ("error" in current) return Effect.fail(current.error);
          const id = nextId++;
          const key = String(id);
          const call = Deferred.makeUnsafe<unknown, Error>();
          pending.set(key, call);
          const send = JsonRpc.stringify(JsonRpc.request(id, method, params)).pipe(
            Effect.flatMap((text) =>
              Effect.mapError(writer.write(text + framing.terminator), connectionLost),
            ),
            Effect.andThen(Effect.never),
          );
          // The write waits for a connection; a failed attempt fails the call.
          return Effect.raceFirst(Deferred.await(call), send).pipe(
            Effect.ensuring(Effect.sync(() => pending.delete(key))),
          );
        });

      /** Fails once the node leaves a call of its own unanswered for `period`. */
      const kept = (period: Duration.Input) =>
        Effect.suspend(() => {
          const id = nextId;
          // A server that answers in order answers a long call first: it is there for as long as
          // one that was sent before is waited for.
          const isBehind = () => Array.from(pending.keys()).some((sent) => Number(sent) < id);
          return request("net_version", []).pipe(
            // any answer shows the node is there, an error included
            Effect.catchTag("RpcError", () => Effect.void),
            Effect.raceFirst(
              Effect.sleep(period).pipe(
                Effect.repeat({ while: isBehind }),
                Effect.andThen(Effect.fail(connectionLost("the keep-alive call was not answered"))),
              ),
            ),
          );
        }).pipe(Effect.delay(period), Effect.forever);
      const keepAlive =
        options.keepAlive === undefined || options.keepAlive === false
          ? Effect.never
          : kept(options.keepAlive);

      // One connection, from open to close. It only ever fails: with why it
      // could not be opened, or why it ended. Text that is not JSON ends it,
      // since nothing after it can be trusted to be a whole message.
      const connection = Effect.gen(function* () {
        const reader = yield* socket.reader.pipe(
          Effect.mapError(unreached),
          // A socket can also die: its constructor throws on a URL it cannot use.
          Effect.catchDefect((defect) => Effect.fail(unreached(defect))),
        );
        const since = yield* Clock.currentTimeMillis;
        yield* SubscriptionRef.set(state, { _tag: "Connected", connection: ++connections, since });
        if (outage !== undefined) yield* Effect.forkScoped(lasted(since));
        const split = framing.splitter(most);
        const read = Effect.gen(function* () {
          while (true) {
            for (const chunk of yield* Effect.mapError(reader.pull, connectionLost)) {
              const texts = split(chunk);
              if (texts === undefined) return yield* Effect.fail(tooLong(name, most));
              for (const text of texts) {
                const parsed = yield* JsonRpc.parse(text);
                const messages: ReadonlyArray<unknown> = Array.isArray(parsed) ? parsed : [parsed];
                for (const message of messages) {
                  yield* dispatch(message, text.length / messages.length);
                }
              }
            }
          }
        });
        return yield* Effect.raceFirst(read, keepAlive);
      }).pipe(
        Effect.scoped,
        // It had opened: whatever breaks from then on, the node may have what was written.
        Effect.catchDefect((defect) => Effect.fail(connectionLost(defect))),
      );

      // Every end of a connection is a failure for the schedule to pace,
      // except that of a connection that had settled, which is replaced at
      // once under a schedule that starts over. Calls are failed after the
      // socket is closed, so none slips onto a connection nobody reads.
      const attempt = Effect.catch(connection, (error) =>
        Effect.gen(function* () {
          const ended = SubscriptionRef.getUnsafe(state);
          const now = yield* Clock.currentTimeMillis;
          const settled = ended._tag === "Connected" && now - ended.since >= settledAfter;
          // What the calls in flight are told is why the connection ended;
          // those made until the next one opens, that there is none.
          const down = error.reason._tag === "Unreachable" ? error : unreached(error);
          yield* SubscriptionRef.set(
            state,
            settled ? { _tag: "Connecting" } : { _tag: "Down", error: down },
          );
          yield* failPending(error);
          const { since, told } = outage ?? { since: now, told: false };
          outage = { since, told: told || !settled };
          if (settled) {
            return yield* Effect.logDebug(
              `${name}: another connection is made at once. ${seal(error).message}`,
            );
          }
          if (!told) {
            yield* Effect.logWarning(
              `${seal(down).message}. It is tried again, and subscriptions wait`,
            );
          }
          return yield* Effect.fail(down);
        }),
      );

      yield* attempt.pipe(
        Effect.retry(options.reconnect ?? defaultReconnect),
        Effect.forever,
        Effect.catch((error) =>
          Effect.andThen(
            SubscriptionRef.set(state, { _tag: "Abandoned", error }),
            Effect.andThen(
              failPending(error),
              Effect.logWarning(
                `${seal(error).message}. It is not tried again: its reconnect schedule has ended`,
              ),
            ),
          ),
        ),
        Effect.forkScoped,
      );

      // A connection that is being made may come: it is down once the attempt has failed.
      const isUp = () => !("error" in SubscriptionRef.getUnsafe(state));
      const until = (up: boolean) =>
        SubscriptionRef.changes(state).pipe(
          Stream.filter(() => isUp() === up),
          Stream.runHead,
          Effect.asVoid,
        );

      // Nothing answers once the connection is closed for good: whoever waits is told.
      yield* Effect.addFinalizer(() => {
        const error = closed("The connection", "before the node answered");
        return Effect.andThen(
          SubscriptionRef.set(state, { _tag: "Abandoned", error }),
          failPending(error),
        );
      });

      const inTime = limited({ name, timeout: options.timeout })(request);
      return Context.make(Transport, { request: inTime }).pipe(
        Context.add(
          Subscriptions,
          Liveness.mark(
            SubscriptionsOver.over({
              request: inTime,
              listen,
              scope,
              isLive: (connection) => {
                const current = SubscriptionRef.getUnsafe(state);
                return current._tag === "Connected" && current.connection === connection;
              },
              connections: SubscriptionRef.changes(state).pipe(
                Stream.mapEffect((current) =>
                  current._tag === "Abandoned"
                    ? Effect.fail(current.error)
                    : Effect.succeed(current),
                ),
                Stream.filter((current) => current._tag === "Connected"),
                Stream.map((current) => current.connection),
              ),
            }),
            { isUp, down: until(false), up: until(true) },
          ),
        ),
      );
    }),
  );
