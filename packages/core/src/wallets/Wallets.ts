/**
 * The wallets a page can talk to: a list, and a stream of it that tells when a
 * wallet announces itself.
 */
import { type Effect, Stream } from "effect";
// The errors of a signer are classes of another module, declared in a private file. They are
// taken through that module, so that a declaration that names one finds the module with it.
import type * as Signer from "../signer/Signer.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";
import { Wallets } from "./service.ts";

export { browser } from "./browser.ts";
export { Wallets } from "./service.ts";
export { all, of } from "./sources.ts";

/** A wallet the page can talk to. */
export interface Wallet {
  /** Stable across visits: the wallet's reverse domain name, `"injected"` for `window.ethereum`. */
  readonly id: string;
  readonly name: string;
  readonly icon?: string;
  /**
   * Asked for when connecting: a wallet that loads an SDK or opens a session does it then. A
   * session is something the user can refuse.
   */
  readonly provider: Effect.Effect<Eip1193.Provider, Signer.Rejected | Signer.Error>;
}

/** The wallets known now. */
export const get: Effect.Effect<ReadonlyArray<Wallet>, never, Wallets> = Wallets.use(
  (wallets) => wallets.get,
);

/** The list now, and again each time a wallet announces itself. */
export const changes: Stream.Stream<ReadonlyArray<Wallet>, never, Wallets> = Stream.unwrap(
  Wallets.useSync((wallets) => wallets.changes),
);
