/**
 * Whether a transport is on the chain it was given for, as an effect that waits for the check:
 * see `checked.ts`. It is kept beside what the check is of.
 *
 * ```text
 * a transport       that checks itself: the one of a layer, and one made of several, which
 *                   checks each. Whoever holds it does not check it again
 * a member          of a merged transport: whether anything was sent to it is known by this
 * `Subscriptions`   what they push is given once the check is done. The calls of a library's
 *                   wait for it already: this is for those that are written by hand
 * ```
 */
import { Effect, Schedule, Stream } from "effect";
import { isGone } from "./failures.ts";
import type { Error, Subscriptions, Transport } from "./service.ts";
import type { Member } from "./Transport.ts";

/** Waits until the chain is known to be the right one, or fails with why it is not. */
export type Here = Effect.Effect<void, Error>;

type Checked = Transport["Service"] | Subscriptions["Service"] | Member;

const checks = new WeakMap<Checked, Here>();

/** Says how to wait for the check of `checked`. */
export const checking = <A extends Checked>(checked: A, here: Here): A => {
  checks.set(checked, here);
  return checked;
};

/** How to wait for the check of something. None for what is not checked by itself. */
export const hereOf = (checked: Checked): Here | undefined => checks.get(checked);

/**
 * Each thing pushed, given once the chain is the right one. The node pushed it, so the
 * connection was there: a question that found none is asked again, and is no failure of the
 * subscription.
 */
export const onceHere =
  (here: Here = Effect.void) =>
  <A, E, R>(pushed: Stream.Stream<A, E, R>): Stream.Stream<A, E | Error, R> => {
    const known = Effect.retry(here, { while: isGone, schedule: Schedule.spaced("1 second") });
    return Stream.mapEffect(pushed, (item) => Effect.as(known, item));
  };
