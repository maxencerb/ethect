/**
 * Which wallet an app is connected to, with which accounts, on which chain:
 * one state, as plain data that can be stored and rendered from.
 */
import { Context, type Duration, type Effect, type Layer, Stream } from "effect";
import type * as Chain from "../chain/Chain.ts";
import { todo, todoLayer, todoSync } from "../internal/todo.ts";
import type * as Address from "../primitives/Address.ts";
import type { Rejected, SignerError } from "../signer/errors.ts";
import type * as Wallets from "./Wallets.ts";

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

/** The connection of an app. */
export class Connection extends Context.Service<
  Connection,
  {
    readonly get: Effect.Effect<State>;
    readonly changes: Stream.Stream<State>;
  }
>()("@ethect/core/Connection") {}

/** `initial` is what storage held: a cookie on a server, the same cookie on the client. */
export const layer: (options?: {
  readonly initial?: State;
  /** How long `reconnect` waits for the remembered wallet to show up. Default 2 seconds. */
  readonly reconnectTimeout?: Duration.Input;
}) => Layer.Layer<Connection, never, Wallets.Wallets> = () => todoLayer("Connection.layer");

/** The active connection. */
export const get: Effect.Effect<State, never, Connection> = Connection.use(
  (connection) => connection.get,
);

/** The state now, and again each time the user changes account, chain or wallet. */
export const changes: Stream.Stream<State, never, Connection> = Stream.unwrap(
  Connection.useSync((connection) => connection.changes),
);

/** Asks the wallet for its accounts. The user sees a prompt. */
export const connect: (
  wallet: Wallets.Wallet,
) => Effect.Effect<Connected, Rejected | SignerError, Connection> = () =>
  todo("Connection.connect");

/**
 * Looks for the remembered wallet and asks for its accounts, without a prompt.
 * Ends as `connected` or as `disconnected`: a wallet that does not show up in time is given up.
 */
export const reconnect: Effect.Effect<State, never, Connection> = todo("Connection.reconnect");

export const disconnect: Effect.Effect<void, never, Connection> = todo("Connection.disconnect");

/** With a `Chain`, a wallet that does not know the chain is offered to add it. */
export const switchChain: (
  chain: number | Chain.Chain,
) => Effect.Effect<void, Rejected | SignerError, Connection> = () => todo("Connection.switchChain");

/** For a cookie or local storage. */
export const toJson: (state: State) => string = () => todoSync("Connection.toJson");

/** Never fails: what is not a state reads as disconnected, a connection as `reconnecting`. */
export const fromJson: (text: string | undefined) => Disconnected | Reconnecting = () =>
  todoSync("Connection.fromJson");
