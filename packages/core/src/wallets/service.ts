import { Context, type Effect, type Stream } from "effect";
import type { Wallet } from "./Wallets.ts";

// Declared in the file of its module, `Wallets`.
export type { Wallet } from "./Wallets.ts";

/** The id of `window.ethereum`, listed while no wallet of the page has announced itself. */
export const INJECTED = "injected";

/** Where the wallets come from. */
export class Wallets extends Context.Service<
  Wallets,
  {
    /** The wallets known now. */
    readonly get: Effect.Effect<ReadonlyArray<Wallet>>;
    /** The list now, and again each time it changes. It ends when the list can no longer change. */
    readonly changes: Stream.Stream<ReadonlyArray<Wallet>>;
  }
>()("@ethect/core/Wallets") {}
