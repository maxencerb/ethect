/**
 * The wallets a page can talk to: a list, and a stream of it that tells when a
 * wallet announces itself.
 */
import { type Effect, Stream } from "effect";
import { type Wallet, Wallets } from "./service.ts";

export { browser } from "./browser.ts";
export { type Wallet, Wallets } from "./service.ts";
export { all, of } from "./sources.ts";

/** The wallets known now. */
export const get: Effect.Effect<ReadonlyArray<Wallet>, never, Wallets> = Wallets.use(
  (wallets) => wallets.get,
);

/** The list now, and again each time a wallet announces itself. */
export const changes: Stream.Stream<ReadonlyArray<Wallet>, never, Wallets> = Stream.unwrap(
  Wallets.useSync((wallets) => wallets.changes),
);
