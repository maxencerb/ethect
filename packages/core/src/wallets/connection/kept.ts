/** What the layer of a connection keeps, and the state an app sees of it. */
import type { Effect, Scope } from "effect";
import type { Wallet } from "../service.ts";
import type { Session } from "./service.ts";
import {
  type Connected,
  type Connecting,
  type Disconnected,
  disconnected,
  type Reconnecting,
  type State,
} from "./state.ts";

/** A session as the layer that opened it holds it: it is the one to close its scope. */
export interface Open extends Session {
  readonly wallet: Wallet;
  readonly scope: Scope.Closeable;
  /** The wallet answered that it is on this chain: the signer of the wallet asks it too. */
  readonly answered: (chainId: number) => Effect.Effect<void>;
}

/** Whether a session is one that `Connection.layer` opened, and not that of another connection. */
export const isOpen = (session: Session): session is Open => "answered" in session;

/** A wallet being asked to connect, and the state shown until it answers. */
export interface Asking {
  readonly wallet: Wallet;
  readonly shown: Connecting;
}

/** The state an app sees is that of `asking`, or else `settled`. */
export interface Kept {
  /** What the wallet last said, or what storage held. */
  readonly settled: Disconnected | Reconnecting | Connected;
  readonly asking?: Asking | undefined;
  /** The wallet `settled` is connected to. */
  readonly session?: Open | undefined;
  /** How many chains the wallet answered with that no `chainChanged` has said yet. */
  readonly unsaid?: number;
}

export const shown = (kept: Kept): State => kept.asking?.shown ?? kept.settled;

/** Disconnected by the user, who left the wallet that was connected, asked or remembered. */
export const leaving = ({ settled, asking, session }: Kept): Disconnected => {
  const known = settled.status === "disconnected" ? settled.left : settled.wallet;
  const left = session?.wallet.id ?? asking?.wallet.id ?? known;
  return left === undefined ? disconnected : { ...disconnected, left };
};
