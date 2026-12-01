/** What a program builds on the subscriptions of a transport that pushes. */
import { Transport } from "@ethect/core";
import { Effect, Stream } from "effect";

/** Each time the node takes the subscription: on the first connection, and on each one after it. */
export const taken = Stream.unwrap(
  Effect.map(Transport.Subscriptions, ({ opened }) => opened(["newHeads"])),
);

/** What it pushes, one connection after the other. */
export const pushed = Stream.switchMap(taken, ({ items }) => items);

/** One of them, as a function of a program takes it. */
export const idOf = (subscription: Transport.Opened) => subscription.id;
