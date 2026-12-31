/**
 * How the calls of subscriptions are sent another way. The `Subscriptions` of a transport
 * send `eth_subscribe` and `eth_unsubscribe` by themselves, with the `request` they were made
 * over. `Transport.wrap` is put around a transport that is already built: for its `request`
 * to see those calls, the subscriptions are made again over a `request` that goes through it.
 *
 * ```text
 * made by subscriptionsOver     made again over the same connection, its calls sent through
 * of a secret WebSocket URL     the same, and what the calls go through sees sealed failures
 * of a merged transport         those of each member, made again
 * of a wrap of requests         those it wraps, made again: it puts nothing around them
 * of a wrap of subscriptions    those it wraps, made again, then wrapped as before
 * written by hand               left as they are: nothing is known of their calls
 * ```
 */
import * as Liveness from "./liveness.ts";
import type { Subscriptions, Transport } from "./service.ts";

/** A way to send calls, made of another one. */
export type Through = (request: Transport["Service"]["request"]) => Transport["Service"]["request"];

const makers = new WeakMap<
  Subscriptions["Service"],
  (through: Through) => Subscriptions["Service"]
>();

/** Says how `subscriptions` are made again with their calls sent through something. */
export const remaking = (
  subscriptions: Subscriptions["Service"],
  again: (through: Through) => Subscriptions["Service"],
): Subscriptions["Service"] => {
  makers.set(subscriptions, again);
  return subscriptions;
};

/**
 * `subscriptions` with their calls sent through `through`. The connection is the same one:
 * what is known of it is known of these too. Subscriptions that did not say how they are made
 * again are given back as they are.
 */
export const remade = (
  subscriptions: Subscriptions["Service"],
  through: Through,
): Subscriptions["Service"] => {
  const again = makers.get(subscriptions);
  return again === undefined
    ? subscriptions
    : Liveness.mark(again(through), Liveness.of(subscriptions));
};

/**
 * `subscriptions`, each opened as `change` says. The connection is the same one: what is known of it
 * is known of these too. A wrap of requests put around them goes below `change`.
 */
export const changed = (
  subscriptions: Subscriptions["Service"],
  change: (opened: Subscriptions["Service"]["opened"]) => Subscriptions["Service"]["opened"],
): Subscriptions["Service"] =>
  Liveness.mark(
    remaking({ opened: change((params) => subscriptions.opened(params)) }, (through) =>
      changed(remade(subscriptions, through), change),
    ),
    Liveness.of(subscriptions),
  );
