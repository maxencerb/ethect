/**
 * Which wallet an app is connected to, with which accounts, on which chain:
 * one state, as plain data that can be stored and rendered from.
 */
import { type Effect, Stream } from "effect";
import type * as Chain from "../chain/Chain.ts";
import type { Rejected, SignerError } from "../signer/errors.ts";
import { Connection } from "./connection/service.ts";
import type { Connected, State } from "./connection/state.ts";
import type * as Wallets from "./Wallets.ts";

export { fromJson, toJson } from "./connection/json.ts";
export { layer } from "./connection/layer.ts";
export { Connection, type Session } from "./connection/service.ts";
export type {
  Connected,
  Connecting,
  Disconnected,
  Reconnecting,
  State,
} from "./connection/state.ts";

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
): Effect.Effect<Connected, Rejected | SignerError, Connection> =>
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
  chain: number | Chain.Chain,
): Effect.Effect<void, Rejected | SignerError, Connection> =>
  Connection.use((connection) => connection.switchChain(chain));
