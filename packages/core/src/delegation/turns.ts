/**
 * Who may send for an account that runs batches. A batch reads what the account runs, then goes out.
 * What gives the account other code in between would have it call an account that runs nothing: the
 * batch is mined, says "success", and none of its calls ran.
 *
 * ```text
 * a batch                        beside other batches
 * what changes the code          alone: after the batches before it, and before those after it
 * ```
 *
 * It holds until something is out, and not until it is mined: the nonces keep the order from there. It is
 * for one signer. What another program sends with the same key is not seen here.
 */
import { Effect, Exit, Semaphore } from "effect";
import type * as Address from "../primitives/Address.ts";
import type { Counter } from "../signer/local/counter.ts";

/** More batches than are ever on their way at once. */
const ALL = 2 ** 30;

interface Turn {
  /** Passed by all, in the order they come: a change is not overtaken by the batches after it. */
  readonly door: Semaphore.Semaphore;
  readonly room: Semaphore.Semaphore;
  /** The contract the account last asked to take. `undefined` when nobody here knows. */
  last: Address.Address | undefined;
}

export const make = () => {
  const turns = new WeakMap<Counter, Turn>();
  const of = (counter: Counter): Turn => {
    const turn = turns.get(counter) ?? {
      door: Semaphore.makeUnsafe(1),
      room: Semaphore.makeUnsafe(ALL),
      last: undefined,
    };
    turns.set(counter, turn);
    return turn;
  };

  return {
    /** What the account last took through here, or is about to. */
    last: (counter: Counter): Address.Address | undefined => turns.get(counter)?.last,

    /** A batch had the account take the contract it runs through. */
    took: (counter: Counter, delegate: Address.Address): void => {
      of(counter).last = delegate;
    },

    /** Sends a batch: nothing changes the code of the account until it is out. */
    running: <A, E, R>(counter: Counter, sending: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
      Effect.suspend(() => {
        const { door, room } = of(counter);
        return Effect.andThen(door.withPermit(Effect.void), room.withPermit(sending));
      }),

    /** Sends what has the account take `delegate`: no batch is between its look and its way out. */
    changing: <A, E, R>(
      counter: Counter,
      delegate: Address.Address,
      sending: Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E, R> =>
      Effect.suspend(() => {
        const turn = of(counter);
        const known = Effect.onExit(sending, (exit) =>
          Effect.sync(() => {
            // cut or refused, it may be on its way or not: the chain is asked what the account runs
            turn.last = Exit.isSuccess(exit) ? delegate : undefined;
          }),
        );
        return turn.door.withPermit(turn.room.withPermits(ALL)(known));
      }),
  };
};
