import { Context, type Effect, type Stream } from "effect";
import type { SignerError } from "../signer/errors.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";

/** A wallet the page can talk to. */
export interface Wallet {
  /** Stable across visits: the wallet's reverse domain name, `"injected"` for `window.ethereum`. */
  readonly id: string;
  readonly name: string;
  readonly icon?: string;
  /** Asked for when connecting: a wallet that loads an SDK or opens a session does it then. */
  readonly provider: Effect.Effect<Eip1193.Provider, SignerError>;
}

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
