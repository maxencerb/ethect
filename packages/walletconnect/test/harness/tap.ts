/** A relay that notes what is published through it, for a test that reads the wire. */
import { Effect } from "effect";
import * as Envelope from "../../src/protocol/envelope.ts";
import type { Key } from "../../src/protocol/keys.ts";
import * as Read from "../../src/protocol/read.ts";
import type { Relay } from "../../src/relay.ts";

export interface Tapped {
  readonly relay: Relay.Relay["Service"];
  /** Everything published, in order. */
  readonly published: Array<Relay.Outgoing>;
}

export const tap = (relay: Relay.Relay["Service"]): Tapped => {
  const published: Array<Relay.Outgoing> = [];
  return {
    published,
    relay: {
      ...relay,
      publish: (message) =>
        Effect.suspend(() => {
          published.push(message);
          return relay.publish(message);
        }),
    },
  };
};

/** What a sealed message holds. */
export const opened = (key: Key, { message }: { readonly message: string }): any =>
  Read.json(Envelope.open(key, message) ?? "");

/** The topic of the tests of a relay alone. */
export const topic = "0a".repeat(32);

/** Listens to a topic, and notes what comes. */
export const listening = (relay: Relay.Relay["Service"], name = topic) =>
  Effect.gen(function* () {
    const heard: Array<string> = [];
    yield* relay.subscribe(name, ({ message }) => Effect.sync(() => void heard.push(message)));
    return heard;
  });
