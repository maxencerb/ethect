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
  unasked,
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

/** A wallet being asked to connect. */
export interface Asking {
  /** The number of this request, as `signer/wallet/waiting.ts` gives them. */
  readonly id: number;
  readonly wallet: Wallet;
  /** The wallet the user had left when this one was picked. */
  readonly left?: string | undefined;
}

/** The state an app sees is `Connecting` for `asking`, or else `settled`. */
export interface Kept {
  /** What the wallet last said, or what storage held. */
  readonly settled: Disconnected | Reconnecting | Connected;
  readonly asking?: Asking | undefined;
  /** The wallet `settled` is connected to. */
  readonly session?: Open | undefined;
  /** How many chains the wallet answered with that no `chainChanged` has said yet. */
  readonly unsaid?: number;
  /**
   * The remembered wallet that gave nothing at this visit, or the connected one that has no account
   * any more. It may still have the app connected.
   */
  readonly unanswered?: string | undefined;
}

/**
 * `now`, once the reconnection that started `from` ended in `to`, unless something else ended it.
 */
export const settle = (now: Kept, from: Kept["settled"], to: Disconnected | Reconnecting): Kept => {
  if (now.settled !== from) return now;
  const missed = from._tag === "Reconnecting" && to._tag === "Disconnected";
  return { ...now, settled: to, ...(missed && { unanswered: from.wallet }) };
};

/** What was shown last for a wallet being asked: the same state is the same object. */
const connecting = new WeakMap<Asking, { readonly over: Kept["settled"]; state: Connecting }>();

export const shown = ({ asking, settled }: Kept): State => {
  if (asking === undefined) return settled;
  const known = connecting.get(asking);
  if (known?.over === settled) return known.state;
  const state: Connecting = {
    _tag: "Connecting",
    wallet: asking.wallet.id,
    ...(asking.left !== undefined && { left: asking.left }),
    ...(settled._tag !== "Disconnected" && { replaces: unasked(settled) }),
  };
  connecting.set(asking, { over: settled, state });
  return state;
};

/** Disconnected by the user, who left the wallet that was connected, asked or remembered. */
export const leaving = ({ settled, asking, session, unanswered }: Kept): Disconnected => {
  const known = settled._tag === "Disconnected" ? settled.left : settled.wallet;
  const left = session?.wallet.id ?? asking?.wallet.id ?? known ?? unanswered;
  return left === undefined ? disconnected : { ...disconnected, left };
};
