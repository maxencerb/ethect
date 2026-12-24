/**
 * Which wallet an app is connected to, with which accounts, on which chain:
 * one state, as plain data that can be stored and rendered from.
 */
import { type Effect, type Scope, Stream } from "effect";
import type * as Chain from "../chain/Chain.ts";
import type * as Address from "../primitives/Address.ts";
import type * as WatchAsset from "../rpc/shapes/wallet/WatchAsset.ts";
// The errors of a signer are classes of another module, declared in a private file. They are
// taken through that module, so that a declaration that names one finds the module with it.
import type * as Signer from "../signer/Signer.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";
import { Connection } from "./connection/service.ts";
import { watchAsset as watch } from "./connection/watch.ts";
import type * as Wallets from "./Wallets.ts";

export { fromCookie, toCookie } from "./connection/cookie.ts";
export { fromJson, toJson } from "./connection/json.ts";
export { layer } from "./connection/layer.ts";
export { Connection } from "./connection/service.ts";

/** Which wallet the app is connected to, with which accounts, on which chain. Plain data. */
export type State = Disconnected | Connecting | Reconnecting | Connected;

export interface Disconnected {
  readonly status: "disconnected";
}

/** The wallet is asking the user. */
export interface Connecting {
  readonly status: "connecting";
  readonly wallet: string;
}

/** Read from storage, not confirmed by the wallet yet. Good enough to render with. */
export interface Reconnecting {
  readonly status: "reconnecting";
  readonly wallet: string;
  readonly accounts: ReadonlyArray<Address.Address>;
  readonly chainId: number;
}

export interface Connected {
  readonly status: "connected";
  readonly wallet: string;
  /** The first is the one the wallet shows as active. */
  readonly accounts: readonly [Address.Address, ...Array<Address.Address>];
  readonly chainId: number;
}

/** The wallet an app is connected to, for as long as it is. */
export interface Session {
  readonly provider: Eip1193.Provider;
  /** Closed when the wallet is no longer the connected one: what listens to it listens in here. */
  readonly scope: Scope.Scope;
}

/** The active connection. */
export const get: Effect.Effect<State, never, Connection> = Connection.use(
  (connection) => connection.get,
);

/** The state now, and again each time the user changes account, chain or wallet. */
export const changes: Stream.Stream<State, never, Connection> = Stream.unwrap(
  Connection.useSync((connection) => connection.changes),
);

/** Asks the wallet for its accounts. The user sees a prompt. */
export const connect = (
  wallet: Wallets.Wallet,
): Effect.Effect<Connected, Signer.Rejected | Signer.Error, Connection> =>
  Connection.use((connection) => connection.connect(wallet));

/**
 * Looks for the remembered wallet and asks for its accounts, without a prompt.
 * Ends as `connected` or as `disconnected`: a wallet that does not show up in time is given up.
 */
export const reconnect: Effect.Effect<State, never, Connection> = Connection.use(
  (connection) => connection.reconnect,
);

export const disconnect: Effect.Effect<void, never, Connection> = Connection.use(
  (connection) => connection.disconnect,
);

/** With a `Chain`, a wallet that does not know the chain is offered to add it. */
export const switchChain = (
  chain: number | Chain.Any,
): Effect.Effect<void, Signer.Rejected | Signer.Error, Connection> =>
  Connection.use((connection) => connection.switchChain(chain));

/**
 * Asks the connected wallet to show a token in its list (EIP-747). It succeeds when the wallet took
 * the request, which does not say that the token was added. A user who says no is a
 * `Signer.Rejected`. Most wallets look for the token on the chain they are on: `switchChain` first
 * when that is another one. It waits for as long as the user does.
 *
 * ```ts
 * Connection.watchAsset({ type: "ERC20", options: { address: USDC, symbol: "USDC", decimals: 6 } })
 * ```
 *
 * ```text
 * service   Connection
 * RPC       wallet_watchAsset, of the connected wallet
 * ```
 */
export const watchAsset: (
  asset: WatchAsset.WatchAsset,
) => Effect.Effect<void, Signer.Rejected | Signer.Error, Connection> = watch;

/**
 * The wallet to sign with: its provider, and a scope that closes when it is no
 * longer the connected one. While the state is `reconnecting`, it waits for a
 * running `reconnect` to end. With no wallet connected, it fails with
 * `SignerError` `"Disconnected"`.
 */
export const session: Effect.Effect<Session, Signer.Error, Connection> = Connection.use(
  (connection) => connection.session,
);
