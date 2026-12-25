import { Context, type Duration, type Effect, type Stream } from "effect";
import type { SafeAppError } from "../../internal/safeAppError.ts";

/**
 * What is known of the page around.
 *
 * - `Asking`: it did not say yet that it is a Safe. Where the browser names Safe{Wallet} as the
 *   page around, it stays so until the Safe answers, however long it takes.
 * - `Safe`: it did.
 * - `Outside`: it is no Safe, or it did not say in 2 seconds, in a browser that does not name it.
 *   An answer that comes later still makes it `Safe`.
 */
export type Around = { readonly _tag: "Asking" | "Safe" | "Outside" };

/** The page around this one, when it is Safe{Wallet}: one listener and one handshake for all. */
export class SafeApp extends Context.Service<
  SafeApp,
  {
    /**
     * Asks the page around one of the methods of Safe Apps, and gives its answer as it is. It
     * waits for the handshake first. `timeout` is how long the answer may take from then on, 10
     * seconds when it is left out: a prompt has to be given `"Infinity"`.
     */
    readonly request: (
      method: string,
      params?: unknown,
      options?: { readonly timeout?: Duration.Input },
    ) => Effect.Effect<unknown, SafeAppError>;
    /** What is known of the page around now. */
    readonly around: Effect.Effect<Around>;
    /** The same, now and each time it changes. */
    readonly changes: Stream.Stream<Around>;
  }
>()("@ethect/core/SafeApp") {}
