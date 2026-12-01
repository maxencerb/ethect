import type * as Address from "../../primitives/Address.ts";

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

export const disconnected: Disconnected = { status: "disconnected" };

/**
 * A state as storage gives it back: a connection is to be confirmed by its
 * wallet, and anything else is no connection.
 */
export const remembered = (state: State): Disconnected | Reconnecting =>
  state.status === "connected" || state.status === "reconnecting"
    ? {
        status: "reconnecting",
        wallet: state.wallet,
        accounts: state.accounts,
        chainId: state.chainId,
      }
    : disconnected;
