/** What is written under a key once the signer was asked: a store may take its time, or refuse. */
import { Effect } from "effect";
import { TxOnceError } from "../errors.ts";

/** How long a store has for one write, once the signer was asked: the receipt waits for it. */
const PATIENCE = "10 seconds";

/** A write that nobody can give up, for as long as a store may take. */
export const patiently = <A>(write: Effect.Effect<A, TxOnceError>): Effect.Effect<A, TxOnceError> =>
  Effect.timeoutOrElse(write, {
    duration: PATIENCE,
    orElse: () =>
      Effect.fail(
        new TxOnceError({
          message: "What was sent under the key was not written in ten seconds",
          cause: undefined,
        }),
      ),
  });

/** What a store refuses once the signer was asked is logged: what it holds is safe as it is. */
export const later = (
  key: string,
  write: Effect.Effect<boolean, TxOnceError>,
): Effect.Effect<void> =>
  Effect.matchEffect(patiently(write), {
    onSuccess: (done) =>
      done
        ? Effect.void
        : Effect.logWarning(
            `"${key}" was freed, or something else is under it: what became of this payment is not written there`,
          ),
    onFailure: (error) =>
      Effect.logWarning(
        `The store refused what became of "${key}": Tx.sendOnce may sign nothing under that key until Tx.forget frees it`,
        error,
      ),
  });
