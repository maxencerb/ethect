/** What the layer of a connection keeps, and the state an app sees of it. */
import type { Scope } from "effect";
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
}

/** The state an app sees is `asking`, or else `settled`. */
export interface Kept {
  /** What the wallet last said, or what storage held. */
  readonly settled: Disconnected | Reconnecting | Connected;
  /** The wallet being asked to connect, shown until it answers. */
  readonly asking?: Connecting | undefined;
  /** The wallet `settled` is connected to. */
  readonly session?: Open | undefined;
}

export const shown = (kept: Kept): State => kept.asking ?? kept.settled;

/** Disconnected by the user, who left the wallet that was connected, asked or remembered. */
export const leaving = ({ settled, asking, session }: Kept): Disconnected => {
  const known = settled.status === "disconnected" ? settled.left : settled.wallet;
  const left = session?.wallet.id ?? asking?.wallet ?? known;
  return left === undefined ? disconnected : { ...disconnected, left };
};
