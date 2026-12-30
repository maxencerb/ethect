/**
 * What a wallet takes away once nobody needs it: one thing after the other for each wallet.
 *
 * ```text
 * cancelled   its own `cancel`: what it shows for a request that was given up
 * replaced    its own `disconnect`: another wallet took its place
 * left        its own `forget` and `disconnect`, at the same time: its user left it. While `replaced`
 *             runs, `forget` alone
 * ```
 */
import { Effect, Exit, Fiber, type Scope } from "effect";
import type { Wallet as Listed } from "../service.ts";

type Ending = "cancelled" | "replaced" | "left";

/** The endings of a connection, which last as long as `scope`. */
export const make = (scope: Scope.Scope) => {
  /** What runs, by the id of the wallet. */
  const endings = new Map<string, { readonly what: Ending; readonly fiber: Fiber.Fiber<void> }>();

  /**
   * Has a wallet end something, once it is done with what it was ending. It runs in `scope`: whoever
   * asked may give up waiting, as a component that goes.
   */
  const ending = (
    id: string,
    what: Ending,
    work: Effect.Effect<void>,
  ): Effect.Effect<Fiber.Fiber<void>> =>
    Effect.suspend(() => {
      const missed = what === "cancelled" ? "give up its prompt" : "end its connection";
      return ended(id).pipe(
        Effect.andThen(work),
        Effect.ignoreCause({ log: "Warn", message: `The wallet ${id} did not ${missed}` }),
        Effect.forkIn(scope),
        Effect.tap((fiber) =>
          Effect.sync(() => {
            endings.set(id, { what, fiber });
            fiber.addObserver(() => {
              if (endings.get(id)?.fiber === fiber) endings.delete(id);
            });
          }),
        ),
      );
    });

  /** Waits for what a wallet is ending when this is called, and for nothing it ends later. */
  const ended = (id: string): Effect.Effect<unknown> => {
    const known = endings.get(id);
    return known === undefined ? Effect.void : Fiber.await(known.fiber);
  };

  /** Has a wallet take away what it shows. */
  const cancel = (wallet: Listed) =>
    wallet.cancel === undefined ? Effect.void : ending(wallet.id, "cancelled", wallet.cancel);

  /**
   * Has a wallet end what it keeps open for the app, and forget the page once its user left. It
   * does both at the same time, and one that dies takes nothing from the other. Gives the fiber that
   * does it.
   */
  const end = (what: "replaced" | "left", id: string, found: Effect.Effect<Listed | undefined>) =>
    Effect.suspend(() => {
      // Nothing was opened since: a wallet is asked again once its ending is over.
      const known = endings.get(id);
      if (known?.what === "left" || known?.what === what) return Effect.succeed(known.fiber);
      return ending(
        id,
        what,
        found.pipe(
          Effect.flatMap((wallet) =>
            Effect.forEach(
              // `forget` first: the wallet can still be asked something.
              [
                what === "left" ? wallet?.forget : undefined,
                known?.what === "replaced" ? undefined : wallet?.disconnect,
              ],
              (work = Effect.void) => Effect.exit(work),
              { concurrency: "unbounded" },
            ),
          ),
          Effect.flatMap(Exit.asVoidAll),
        ),
      );
    });

  return { cancel, end, ended };
};
