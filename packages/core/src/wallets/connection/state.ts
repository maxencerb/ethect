import type { Disconnected, Reconnecting, State } from "../Connection.ts";

// The states are declared in the file of their module, `Connection`.
export type { Connected, Connecting, Disconnected, Reconnecting, State } from "../Connection.ts";

export const disconnected: Disconnected = { status: "disconnected" };

/**
 * A state as storage gives it back: a connection is to be confirmed by its
 * wallet, a wallet the user left stays so, and a prompt is no connection.
 */
export const remembered = (state: State): Disconnected | Reconnecting =>
  state.status === "connected" || state.status === "reconnecting"
    ? {
        status: "reconnecting",
        wallet: state.wallet,
        accounts: state.accounts,
        chainId: state.chainId,
        ...(state.host && { host: true }),
      }
    : state.left === undefined
      ? disconnected
      : { ...disconnected, left: state.left };
