/**
 * The wallets a page can talk to: a list, and a stream of it that tells when a
 * wallet announces itself.
 */
import { Context, type Effect, type Layer, Stream } from "effect";
import { todoLayer } from "../internal/todo.ts";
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
    readonly get: Effect.Effect<ReadonlyArray<Wallet>>;
    readonly changes: Stream.Stream<ReadonlyArray<Wallet>>;
  }
>()("@ethect/core/Wallets") {}

/** The wallets known now. */
export const get: Effect.Effect<ReadonlyArray<Wallet>, never, Wallets> = Wallets.use(
  (wallets) => wallets.get,
);

/** The list now, and again each time a wallet announces itself. */
export const changes: Stream.Stream<ReadonlyArray<Wallet>, never, Wallets> = Stream.unwrap(
  Wallets.useSync((wallets) => wallets.changes),
);

/** Injected wallets: EIP-6963 announcements, and `window.ethereum` when none announced it. */
export const browser: Layer.Layer<Wallets> = todoLayer("Wallets.browser");

/** A fixed list: none on a server, a fake in a test, a wallet of your own. */
export const of: (wallets: ReadonlyArray<Wallet>) => Layer.Layer<Wallets> = () =>
  todoLayer("Wallets.of");

/** Several sources as one list. */
export const all: (...sources: ReadonlyArray<Layer.Layer<Wallets>>) => Layer.Layer<Wallets> = () =>
  todoLayer("Wallets.all");
