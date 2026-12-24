/**
 * The first operation of an account goes alone: it puts the code of the account on the chain.
 *
 * An entry point refuses every other operation that deploys an account once one did (AA10), and
 * so does a bundler while one is on its way. It is the same for one that delegates the account
 * (EIP-7702): Alto keeps one authorization per account, and refuses the next operation that has
 * one, or puts it in the place of the first.
 *
 * ```text
 * the account is there      each send goes at once
 * it is not                 one send carries what puts it there. The others wait, before anybody
 *                           is asked to sign them, until that operation is over
 *   it ran, or reverted     the account is there: they go
 *   it was dropped          the next one is the first
 * the account was there,    its code is read again. A reorganization may have taken away the block
 * and refuses a send        that deployed it: the send then starts again, and deploys it
 * ```
 */
import { Data, Effect, Semaphore } from "effect";
import type * as Hash from "../../primitives/Hash.ts";
import type { Arrival } from "../operation/prepare.ts";

/**
 * An account that was there is no more: somebody took back the code a key delegated to, or the
 * block that deployed it is gone. The send that finds it starts again, in turn.
 */
export class Away extends Data.TaggedError("Away") {}

export interface First<E, R> {
  /** What puts the account on the chain: nothing once it is there. */
  readonly arrival: Effect.Effect<Arrival, E, R>;
  /** Runs a send when its turn comes, with what it has to carry. */
  readonly inTurn: <E2, R2>(
    send: (arrival: Effect.Effect<Arrival, E | Away, R>) => Effect.Effect<Hash.Hash, E2 | Away, R2>,
  ) => Effect.Effect<Hash.Hash, E | E2, R | R2>;
  /** An operation is over, whoever looked. One that ran did so in an account that is there. */
  readonly over: (hash: Hash.Hash, ran: boolean) => void;
}

export const make = <E, R>({
  read,
  stays,
  ended,
  refused,
  away,
}: {
  /** Asks the chain what puts the account there. */
  readonly read: Effect.Effect<Arrival, E, R>;
  /**
   * Whether an account that is there stays: a contract does. One that delegates may stop, or take
   * the code of another contract, and is looked at each time.
   */
  readonly stays: boolean;
  /** Waits for the end of an operation. */
  readonly ended: (hash: Hash.Hash) => Effect.Effect<unknown, E, R>;
  /** Whether a send failed because its operation was refused: nothing of it was sent. */
  readonly refused: (error: unknown) => boolean;
  /** An account that was there is no more: what was known of it is to be forgotten. */
  readonly away: () => void;
}): First<E, R> => {
  const turn = Semaphore.makeUnsafe(1);
  let there = false;
  /** The operation that puts the account there, while it is on its way. */
  let first: Hash.Hash | undefined;

  const arrival = Effect.suspend(() =>
    there && stays
      ? Effect.succeed<Arrival>({})
      : Effect.tap(read, ({ factory }) =>
          Effect.sync(() => {
            there = factory === undefined;
          }),
        ),
  );

  /** Whether an account that was there is no more, as the chain says it now. */
  const isAway = Effect.suspend(() => {
    there = false;
    return Effect.match(arrival, {
      // the next send asks again
      onFailure: () => false,
      onSuccess: ({ factory }) => factory !== undefined,
    });
  });

  const over = (hash: Hash.Hash, ran: boolean) => {
    if (first !== hash) return;
    first = undefined;
    there = ran;
  };

  return {
    arrival,
    over,
    inTurn: <E2, R2>(
      send: (
        arrival: Effect.Effect<Arrival, E | Away, R>,
      ) => Effect.Effect<Hash.Hash, E2 | Away, R2>,
    ) => {
      /** The send that puts the account there: alone, and once nothing does. */
      const alone = turn.withPermit(
        Effect.gen(function* () {
          // the send before this one may have found the account, or be the first
          if (there || first !== undefined) return undefined;
          const found = yield* arrival;
          if (found.factory === undefined) return undefined;
          first = yield* send(Effect.succeed(found));
          return first;
        }),
      );
      /** A send of an account that is there, beside the others. Nothing when it is no more. */
      const beside = send(
        Effect.flatMap(arrival, (found) =>
          found.factory === undefined ? Effect.succeed(found) : Effect.fail(new Away()),
        ),
      ).pipe(
        Effect.catch((error) =>
          Effect.flatMap(
            error instanceof Away
              ? Effect.succeed(true)
              : refused(error)
                ? isAway
                : Effect.succeed(false),
            (gone) => (gone ? Effect.sync(away) : Effect.fail(error)),
          ),
        ),
      ) as Effect.Effect<Hash.Hash | undefined, E2, R | R2>;
      return Effect.gen(function* () {
        while (true) {
          const sent = yield* there ? beside : alone;
          if (sent !== undefined) return sent;
          const before = first;
          if (there || before === undefined) continue;
          yield* ended(before);
          over(before, false);
        }
      }) as Effect.Effect<Hash.Hash, E | E2, R | R2>;
    },
  };
};
