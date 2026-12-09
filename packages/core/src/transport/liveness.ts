/**
 * Whether the connection of a transport that can push is there. A merged transport reads it
 * to know which of its members holds the subscriptions.
 *
 * Only a transport whose connection is replaced when it drops says it: a socket. For any
 * other, a wallet's provider or a transport of your own, the connection is taken to be there.
 */
import { Effect } from "effect";
import type { Subscriptions } from "./service.ts";

export interface Liveness {
  /** Whether a connection is open or being made. It is not once an attempt to make one failed. */
  readonly isUp: () => boolean;
  /** Done when no connection is there. */
  readonly down: Effect.Effect<void>;
  /** Done when one is. */
  readonly up: Effect.Effect<void>;
}

const always: Liveness = { isUp: () => true, down: Effect.never, up: Effect.void };

const known = new WeakMap<Subscriptions["Service"], Liveness>();

/** Says how the connection behind `subscriptions` is watched. */
export const mark = (
  subscriptions: Subscriptions["Service"],
  liveness: Liveness,
): Subscriptions["Service"] => {
  known.set(subscriptions, liveness);
  return subscriptions;
};

/** What is known of the connection behind `subscriptions`. */
export const of = (subscriptions: Subscriptions["Service"]): Liveness =>
  known.get(subscriptions) ?? always;
