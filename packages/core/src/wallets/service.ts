import { Context, Data, type Effect, type Stream } from "effect";
import type { Wallet } from "./Wallets.ts";

// Declared in the file of its module, `Wallets`.
export type { Wallet } from "./Wallets.ts";

/** The id of `window.ethereum`, until its wallet announces itself under its own. */
export const INJECTED = "injected";

/** Error: the rest of a list of wallets could not be loaded. Exported as `Wallets.Error`. */
export class WalletsError extends Data.TaggedError("WalletsError")<{
  /**
   * - `Unreachable`: where the list is did not answer, or the person is offline
   * - `Unexpected`: it answered something else than a list
   */
  readonly reason: { readonly _tag: "Unreachable" } | { readonly _tag: "Unexpected" };
  readonly message: string;
  readonly cause?: unknown;
}> {}

/** Where the wallets come from. */
export class Wallets extends Context.Service<
  Wallets,
  {
    /** The wallets known now. */
    readonly get: Effect.Effect<ReadonlyArray<Wallet>>;
    /** The list now, and again each time it changes. It ends when the list can no longer change. */
    readonly changes: Stream.Stream<ReadonlyArray<Wallet>>;
    /**
     * Loads the wallets that the list does not have yet, for a source that has hundreds of them:
     * they are in the list once it is done. Left out by a source that has them all.
     */
    readonly more?: Effect.Effect<void, WalletsError>;
  }
>()("@ethect/core/Wallets") {}
