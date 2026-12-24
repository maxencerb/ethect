/** A relay in the exports of a library. */
import { Relay } from "@ethect/walletconnect/relay";
import { Effect, type Layer } from "effect";

export const socket = Relay.webSocket({
  url: "wss://relay.example",
  requestTimeout: "30 seconds",
});
export const reown = Relay.reown({ projectId: "abc" });
export const memory = Relay.memory;
export const tabs = Relay.acrossTabs(socket);
export const shared = <E, R>(relay: Layer.Layer<Relay.Relay, E, R>) => Relay.acrossTabs(relay);

export const publish = (message: Relay.Outgoing) =>
  Relay.Relay.use((relay) => relay.publish(message));
export const id = Relay.Relay.use((relay) => relay.id);
export const failure = Effect.flip(id);
