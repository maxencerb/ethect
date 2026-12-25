import { Layer } from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import type { WebSocketConstructor } from "effect/socket/Socket";
import { Relay } from "./service.ts";
import { make } from "./socket.ts";

/**
 * Reown's relay, with the name its identity is kept under. An app and a wallet that share a store
 * have one each: a relay gives a client nothing of what that client published.
 */
export const reown = ({
  keptAs,
  projectId,
}: {
  readonly projectId: string;
  readonly keptAs: string;
}): Layer.Layer<Relay, never, KeyValueStore | WebSocketConstructor> =>
  Layer.effect(Relay)(make({ url: "wss://relay.walletconnect.org", projectId, keptAs }));
