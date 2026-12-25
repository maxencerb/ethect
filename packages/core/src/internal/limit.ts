/**
 * What a time limit has to know once it is over: whether something may have left. The verbs of `Tx`
 * give it (`tx/limited.ts`), and a signer says into it what is about to leave, just before it does.
 *
 * ```text
 * a verb asks a signer       "unnamed": a signer that says nothing here may have sent it
 * a signer of this library   "nothing", as it begins
 *   a wallet is asked        "unnamed", or the handle of the id that was chosen here
 *   bytes go to a node       the pending, with the nonce it takes
 *   it was refused           "nothing", or what went out before
 * ```
 *
 * With no limit nobody listens, and nothing is kept.
 */
import { Context, Effect } from "effect";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type * as Tx from "../tx/Tx.ts";

/** What may have left: nothing, something that has no name here, or what can be waited for. */
export type Left = "nothing" | "unnamed" | Tx.Pending;

export interface Listener {
  /** Takes what is about to leave. `false` once the time is over: it must not leave any more. */
  readonly leaves: (left: Left) => boolean;
  /** Takes the receipts of what is waited for, as far as it is in a block. */
  readonly mined: (receipts: ReadonlyArray<Receipt.Receipt>) => void;
}

export const Limit: Context.Reference<Listener | undefined> = Context.Reference<
  Listener | undefined
>("@ethect/core/Tx/Limit", { defaultValue: () => undefined });

/** Says what is about to leave. Once the time is over it goes no further: nothing leaves. */
export const leaves = (left: Left): Effect.Effect<void> =>
  Effect.flatMap(Limit, (limit) =>
    limit === undefined || limit.leaves(left) ? Effect.void : Effect.interrupt,
  );

/** Says which receipts a wait has so far. */
export const mined = (
  receipts: () => ReadonlyArray<Receipt.Receipt>,
): Effect.Effect<void, never, never> =>
  Effect.map(Limit, (limit) => {
    if (limit !== undefined) limit.mined(receipts());
  });

/**
 * For a signer that sends through another one: what that one says is about to leave is `named` as
 * this one gives it. It may be a signer of a program, which says nothing.
 */
export const relaying =
  (named: (left: "unnamed" | Tx.Pending) => Left) =>
  <A, E, R>(sending: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.updateService(
      Effect.andThen(leaves("unnamed"), sending),
      Limit,
      (limit): Listener | undefined =>
        limit && {
          ...limit,
          leaves: (left) => limit.leaves(left === "nothing" ? left : named(left)),
        },
    );
