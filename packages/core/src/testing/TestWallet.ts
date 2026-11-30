/**
 * A wallet a test controls, over a node: what it answers, which account and
 * chain it is on. An EIP-1193 provider that behaves as a browser wallet does.
 */
import type { Effect } from "effect";
import { todo } from "../internal/todo.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";
import type * as Transport from "../transport/service.ts";
import type * as Wallets from "../wallets/Wallets.ts";

/** What the wallet holds, and what its user answers. */
export interface Options {
  /** Accounts the node has unlocked. */
  readonly accounts: ReadonlyArray<Address.Address>;
  /** What `wallet_getCapabilities` says. `"none"`: the wallet has no EIP-5792. */
  readonly atomic?: "supported" | "ready" | "unsupported" | "none";
  /** What the user answers to a prompt. Default: yes to everything. */
  readonly approve?: (request: { readonly method: string; readonly params?: unknown }) => boolean;
  /** The chains the wallet knows. Switching to another answers 4902. */
  readonly chains?: ReadonlyArray<number>;
}

/** A wallet a test controls: what it answers, which account and chain it is on. */
export interface TestWallet {
  readonly provider: Eip1193.Provider;
  /** The same, as a wallet for `Wallets.of`. */
  readonly wallet: Wallets.Wallet;
  /** Every request it received, in order. */
  readonly requests: Effect.Effect<
    ReadonlyArray<{ readonly method: string; readonly params?: unknown }>
  >;
  readonly setAccounts: (accounts: ReadonlyArray<Address.Address>) => Effect.Effect<void>;
  readonly setChain: (chainId: number) => Effect.Effect<void>;
  readonly disconnect: Effect.Effect<void>;
}

/** Over the node of the transport in context. Undone when the scope closes. */
export const make: (
  options: Options,
) => Effect.Effect<TestWallet, never, Transport.Transport> = () => todo("TestWallet.make");
