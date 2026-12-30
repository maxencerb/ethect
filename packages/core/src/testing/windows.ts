/**
 * The windows that the wallet of a test opens, and what its user answers in each.
 *
 * ```text
 * prompt         `approve` answers, once for each. `withdraw` closes those that are open: the wallet
 *                moved to another chain, or was disconnected. When `approve` dies, the request is
 *                refused, and the scope of the wallet ends with that defect
 * connects       one window at a time. What becomes of a second request is a quirk of the wallet
 * ```
 */
import { Cause, Deferred, Effect } from "effect";
import type { Failure } from "./MockProvider.ts";
import { type Quirks, refusal } from "./quirks/shared.ts";
import type { Options, Request } from "./TestWallet.ts";

/** The windows of a wallet, all of them closed. */
export const windows = Effect.fnUntraced(function* ({
  approve,
  connectingTwice,
  still,
}: {
  readonly approve: NonNullable<Options["approve"]>;
  readonly connectingTwice: Quirks["connectingTwice"];
  /** Fails once the wallet is disconnected. */
  readonly still: Effect.Effect<void, Failure>;
}) {
  /** What `approve` died of: the page hears of a refusal, and the test must not pass. */
  let broken: Cause.Cause<never> | undefined;
  yield* Effect.addFinalizer(() => (broken === undefined ? Effect.void : Effect.failCause(broken)));

  /** Fails when the prompts that are open now are taken away. */
  let prompts = Deferred.makeUnsafe<never, Failure>();
  const withdraw = (why: Effect.Effect<never, Failure>) => {
    const open = prompts;
    prompts = Deferred.makeUnsafe();
    Deferred.doneUnsafe(open, why);
  };

  /** How the window that connects the page ends, while it is open. */
  let connection: Deferred.Deferred<void, Failure> | undefined;
  /** Opens the window that connects the page. There is one at a time, however often it is asked. */
  const connects = (asked: Effect.Effect<void, Failure>): Effect.Effect<void, Failure> =>
    Effect.suspend(() => {
      if (connection !== undefined) {
        const first = Deferred.await(connection);
        const next = Effect.andThen(
          Effect.exit(first),
          Effect.suspend(() => connects(asked)),
        );
        return connectingTwice(first, next);
      }
      const mine = Deferred.makeUnsafe<void, Failure>();
      connection = mine;
      return Effect.onExit(asked, (exit) =>
        Effect.sync(() => {
          connection = undefined;
          Deferred.doneUnsafe(mine, exit);
        }),
      );
    });

  /** What the user answers in one window of the wallet, unless it is taken away before. */
  const prompt = (request: Request) =>
    Effect.suspend(() => {
      const taken = prompts;
      return Effect.suspend(() => {
        const answer = approve(request);
        return typeof answer === "boolean" ? Effect.succeed(answer) : answer;
      }).pipe(
        Effect.catchCause((cause) => {
          // Interrupted by itself: a window that is closed with no answer, which is a no.
          if (Cause.hasInterruptsOnly(cause)) return Effect.succeed(false);
          broken ??= cause;
          return refusal(
            -32603,
            `\`approve\` of the test wallet failed: ${String(Cause.squash(cause))}`,
          );
        }),
        Effect.raceFirst(Deferred.await(taken)),
        // Answered in the turn it was taken away in: it was taken away.
        Effect.tap(() => (Deferred.isDoneUnsafe(taken) ? Deferred.await(taken) : Effect.void)),
        Effect.tap(() => still),
      );
    });

  return { connects, prompt, withdraw };
});
