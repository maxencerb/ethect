/**
 * The relay: the server between an app and a wallet, which carries their messages and cannot read
 * them. `reown` is the one every wallet is on, `webSocket` any other, and `memory` one in this
 * process.
 */
import {
  type DateTime,
  Deferred,
  type Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Scope,
  Stream,
} from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import type { WebSocketConstructor } from "effect/socket/Socket";
import type { RelayError } from "./errors.ts";
import { nameAt } from "./identity.ts";
import { make as inMemory } from "./memory.ts";
import { reown as onReown } from "./reown.ts";
import { Relay } from "./service.ts";
import { make as overSocket } from "./socket.ts";
import { make as overTabs } from "./tabs.ts";

export { RelayError as Error } from "./errors.ts";
export { Relay } from "./service.ts";

/** What is handed to a relay: it reads all of it, and not what is sealed in `message`. */
export interface Outgoing {
  readonly topic: string;
  readonly message: string;
  /** What kind of message it is: 1108 for a request, 1109 for its answer. */
  readonly tag: number;
  /** How long the relay keeps it for a side that is away, in seconds. */
  readonly ttl: number;
  /**
   * When it is of no use any more, in milliseconds since 1970: it is not sent after that. Default:
   * once its `ttl` is over.
   */
  readonly until?: number;
  /** Whether the person should be told: the push notification of a wallet. */
  readonly prompt?: boolean;
}

/** What a relay hands over. */
export interface Incoming {
  readonly topic: string;
  readonly message: string;
  readonly tag: number;
  /** When it was published, in seconds since 1970. */
  readonly publishedAt: number;
}

/**
 * Where the connection to the relay stands:
 *
 * - `Idle`: nothing to listen to, and nothing to send. No socket is open.
 * - `Connecting`: a socket is being opened, for the first time or in the place of one that was lost.
 * - `Connected`: the relay answers. One that went silent is found out within a minute, and at once
 *   when the browser says that the network is gone.
 * - `Away`: the last attempt failed, and the next ones go on. What is published waits here. `since`
 *   is when the connection was lost, and `error` says why.
 */
export type State =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Connecting" }
  | { readonly _tag: "Connected" }
  | {
      readonly _tag: "Away";
      /** When the connection was lost. */
      readonly since: DateTime.Utc;
      /** Why the last attempt failed. */
      readonly error: RelayError;
    };

/**
 * Where the connection to the relay stands: the state there is, and then each one that follows. For
 * a page that says "offline", and that does not call sent what waits for the relay to be back.
 */
export const changes: Stream.Stream<State, never, Relay> = Stream.unwrap(
  Effect.map(Relay, (relay) => relay.changes),
);

/** What a relay is told of the app, and how long a call waits for it. */
export interface Options {
  /** Sent when the socket opens, for a relay that asks for one. */
  readonly projectId?: string;
  /**
   * How long a call waits for the relay before it fails with `Unreachable`, with nothing sent.
   * Default 30 seconds. A message that went out is waited for longer: for as long as it is good.
   */
  readonly requestTimeout?: Duration.Input;
}

/**
 * The relay at `url`, as `wss://relay.example.com`. Give one that holds a key as a `Redacted`: then no
 * failure shows it.
 *
 * It opens with the `WebSocketConstructor` in context: `Socket.layerWebSocketConstructorGlobal`
 * where there is a global `WebSocket`, or the one of your platform. The socket opens for the first
 * topic and closes with the last one, and is opened again when it is lost. The identity this program
 * has at this relay is drawn once, and kept in the `KeyValueStore`. At another relay it has another
 * one, and so a session is of the relay it was made on.
 */
export const webSocket = (
  url: string | URL | Redacted.Redacted<string>,
  options: Options = {},
): Layer.Layer<Relay, never, KeyValueStore | WebSocketConstructor> => {
  const address = Redacted.isRedacted(url) ? url : String(url);
  return Layer.effect(Relay)(overSocket({ ...options, url: address, keptAs: nameAt(address) }));
};

/** The relay every existing wallet is on: Reown's. It asks for the id of a project. */
export const reown = (options: {
  readonly projectId: string;
}): Layer.Layer<Relay, never, KeyValueStore | WebSocketConstructor> =>
  onReown({ projectId: options.projectId, keptAs: "walletconnect/relay" });

/** A relay in this process: for tests, and for two sides in one program. */
export const memory: Layer.Layer<Relay> = Layer.effect(Relay)(inMemory);

/**
 * One relay for all the tabs of an app, made of the relay each of them has. The tabs share a
 * store, so they are one client to a relay, which hands each message to one socket of a client:
 * here one tab opens the socket, and passes on what comes to the others. When it is closed,
 * another one takes its place.
 *
 * It takes a browser with `navigator.locks` and `BroadcastChannel`, which all have since 2022.
 * Without them, it is the relay it is made of.
 */
export const acrossTabs = <E, R>(relay: Layer.Layer<Relay, E, R>): Layer.Layer<Relay, E, R> =>
  Layer.effect(Relay)(
    Effect.gen(function* () {
      const own = yield* Relay;
      const scope = yield* Effect.scope;
      const { locks } = (globalThis.navigator ?? {}) as Partial<Navigator>;
      if (locks === undefined || globalThis.BroadcastChannel === undefined) return own;
      const joined = Effect.gen(function* () {
        // Its identity is what the tabs have in common. One that cannot be read fails each call.
        const id = yield* Effect.option(own.id);
        if (Option.isNone(id)) return own;
        // The number is of what the tabs say to each other: those of another version of this page
        // are left alone.
        const name = `walletconnect/relay/1/${id.value}`;
        const channel = yield* Effect.option(Effect.try(() => new BroadcastChannel(name)));
        return Option.isNone(channel)
          ? own
          : yield* overTabs(own, { locks, name, channel: channel.value });
      });
      /** The states of the relay between the tabs, once there is one. None once this one is closed. */
      const there = yield* Effect.acquireRelease(Deferred.make<Stream.Stream<State>>(), (there) =>
        Deferred.succeed(there, Stream.empty),
      );
      // At the first call: a visit that connects nothing draws no identity, and joins no tab.
      const all = yield* Effect.cached(
        Effect.uninterruptible(Effect.provideService(joined, Scope.Scope, scope)).pipe(
          Effect.tap(({ changes }) => Deferred.succeed(there, changes)),
        ),
      );
      const later = Stream.unwrap(Deferred.await(there));
      return {
        changes: Stream.suspend(() =>
          Deferred.isDoneUnsafe(there)
            ? later
            : Stream.changes(Stream.concat(Stream.succeed<State>({ _tag: "Idle" }), later)),
        ),
        id: own.id,
        publish: (message) => Effect.flatMap(all, ({ publish }) => publish(message)),
        subscribe: (topic, receive) =>
          Effect.flatMap(all, ({ subscribe }) => subscribe(topic, receive)),
        refresh: (topic) => Effect.flatMap(all, ({ refresh }) => refresh(topic)),
      };
    }),
  ).pipe(Layer.provide(relay));
