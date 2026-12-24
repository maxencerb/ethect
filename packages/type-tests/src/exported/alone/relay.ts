/** A relay alone: the module by its own path, and never the entry point. */
import * as Relay from "@ethect/walletconnect/relay/Relay";

export const socket = Relay.webSocket({ url: "wss://relay.example" });
export const tabs = Relay.acrossTabs(socket);
export const memory = Relay.memory;
export const id = Relay.Relay.use((relay) => relay.id);
export const publish = (message: Relay.Outgoing) =>
  Relay.Relay.use((relay) => relay.publish(message));
