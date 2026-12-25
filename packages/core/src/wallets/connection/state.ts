import type { Connected, Disconnected, Reconnecting, State } from "../Connection.ts";

// The states are declared in the file of their module, `Connection`.
export type { Connected, Connecting, Disconnected, Reconnecting, State } from "../Connection.ts";

export const disconnected: Disconnected = { _tag: "Disconnected" };

/**
 * A state as storage gives it back: a connection is to be confirmed by its
 * wallet, and a wallet the user left stays so. A prompt is no connection, but
 * its user may answer it once the page is closed: the wallet is one to ask.
 */
export const restored = (state: State): Disconnected | Reconnecting => {
  if (state._tag === "Connecting") {
    const { left, replaces, wallet: asked } = state;
    return replaces === undefined
      ? { ...disconnected, ...(left !== undefined && { left }), asked }
      : { ...restored(replaces), asked };
  }
  const more = "asked" in state && state.asked !== undefined ? { asked: state.asked } : undefined;
  if (state._tag === "Disconnected") {
    const { left } = state;
    return left === undefined && more === undefined
      ? disconnected
      : { ...disconnected, ...(left !== undefined && { left }), ...more };
  }
  // Of another shape: what an app parsed by itself may be one that an earlier version wrote.
  if (state._tag !== "Connected" && state._tag !== "Reconnecting") return disconnected;
  return {
    _tag: "Reconnecting",
    wallet: state.wallet,
    accounts: state.accounts,
    chainId: state.chainId,
    ...(state.host && { host: true }),
    ...more,
  };
};

/** The same state, with no wallet left to ask first. `asked` is optional: it is one still. */
export const unasked = <Settled extends Disconnected | Reconnecting | Connected>(
  state: Settled,
): Settled => {
  if (!("asked" in state)) return state;
  const { asked: _, ...rest } = state;
  return rest as Settled;
};
