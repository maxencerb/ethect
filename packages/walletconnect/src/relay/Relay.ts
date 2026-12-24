/**
 * The relay: the server between an app and a wallet, which carries their messages and cannot read
 * them. `reown` is the one every wallet is on, `webSocket` any other, and `memory` one in this
 * process.
 */
import { type Duration, Effect, Layer, Option, type Redacted } from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import type { WebSocketConstructor } from "effect/socket/Socket";
import { make as inMemory } from "./memory.ts";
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

export interface Options {
  /** `wss://relay.example.com`. `Redacted` when it holds a key: then no failure shows it. */
  readonly url: string | Redacted.Redacted<string>;
  /** Sent when the socket opens, for a relay that asks for one. */
  readonly projectId?: string;
  /** How long a call waits for the relay before it fails with `Unreachable`. Default 30 seconds. */
  readonly patience?: Duration.Input;
}

/** The layer over a WebSocket, with the name its identity is kept under. */
const kept = (options: Options & { readonly keptAs: string }) =>
  Layer.effect(Relay)(overSocket(options));

/**
 * A relay over a WebSocket. The socket opens for the first topic and closes with the last one,
 * and is opened again when it is lost. The identity this program has at the relay is drawn once,
 * and kept in the `KeyValueStore`.
 */
export const webSocket = (
  options: Options,
): Layer.Layer<Relay, never, WebSocketConstructor | KeyValueStore> =>
  kept({ ...options, keptAs: "walletconnect/relay" });

/** The relay every existing wallet is on: Reown's. It asks for the id of a project. */
export const reown = (options: {
  readonly projectId: string;
}): Layer.Layer<Relay, never, WebSocketConstructor | KeyValueStore> =>
  webSocket({ url: "wss://relay.walletconnect.org", projectId: options.projectId });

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
      // Its identity is what the tabs have in common. One that cannot be read fails each call.
      const id = yield* Effect.option(own.id);
      const { locks } = (globalThis.navigator ?? {}) as Partial<Navigator>;
      if (Option.isNone(id) || locks === undefined || globalThis.BroadcastChannel === undefined) {
        return own;
      }
      const name = `walletconnect/relay/${id.value}`;
      return yield* overTabs(own, { locks, name, channel: new BroadcastChannel(name) });
    }),
  ).pipe(Layer.provide(relay));
