/**
 * Whether what pushes is on the chain it was given for. Its calls say so where they are known:
 * they are requests, which wait for the check. Subscriptions written by hand make calls nobody
 * sees, so the layer of a chain leaves its check beside them, and whoever subscribes waits for
 * it first.
 */
import { Effect } from "effect";
import type { Error, Subscriptions } from "./service.ts";
import type { Through } from "./through.ts";

/** Waits until the chain of a transport is known to be the right one, or fails with why not. */
export type Here = Effect.Effect<void, Error>;

/** The check that all that goes `through` waits for, before anything is subscribed to. */
export const hereBy = (through: Through): Here =>
  Effect.asVoid(through(() => Effect.void)("eth_subscribe", []));

const checks = new WeakMap<Subscriptions["Service"], Here>();

/** Says what to wait for before `subscriptions` are used. */
export const checking = (
  subscriptions: Subscriptions["Service"],
  here: Here,
): Subscriptions["Service"] => {
  checks.set(subscriptions, here);
  return subscriptions;
};

/** What to wait for before `subscriptions` are used. */
export const checkOf = (subscriptions: Subscriptions["Service"]): Here =>
  checks.get(subscriptions) ?? Effect.void;
