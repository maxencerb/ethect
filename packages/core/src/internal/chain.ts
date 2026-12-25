/**
 * The chain each transport was given for. `Transport.layer` and `Transport.chains` say it
 * when they build a transport, and what is asked of that transport reads it here: its id
 * without a request, where its Multicall3 is, how often its blocks come.
 *
 * It is kept by the transport itself, the object that sends the requests. A transport that
 * wraps another one is another object: nothing is known of its chain, and it is asked.
 *
 * A transport over a wallet is marked where it is made: given for no chain, it is on whichever
 * chain its user has the wallet on, and it moves. Every wrap of a transport is of
 * a chain, `Transport.wrap`, `measured`, `fallback`, `weighted`, `custom`: what it makes is
 * registered for that chain, and the mark of what it wraps does not matter.
 */
import type * as Chain from "../chain/Chain.ts";
import type { Transport } from "../transport/service.ts";

const chains = new WeakMap<Transport["Service"], Chain.Chain>();
const wallets = new WeakSet<Transport["Service"]>();
const mute = new WeakSet<Transport["Service"]>();

/** Says that a transport sends to a wallet, whose chain its user changes. */
export const mark = (transport: Transport["Service"]): void => {
  wallets.add(transport);
};

/** Whether a transport is a wallet's given for no chain: the chain of its answers can change. */
export const moving = (transport: Transport["Service"]): boolean =>
  wallets.has(transport) && !chains.has(transport);

/** Says that a transport has no `Subscriptions`: those around it are of another transport. */
export const silence = (transport: Transport["Service"]): void => {
  mute.add(transport);
};

/** Whether a transport is known to push nothing. */
export const pushesNothing = (transport: Transport["Service"]): boolean => mute.has(transport);

/** Says which chain a transport is given for: a node on another one answers nothing through it. */
export const register = (transport: Transport["Service"], chain: Chain.Chain): void => {
  chains.set(transport, chain);
};

/** The chain a transport was given for. None for a transport provided on its own. */
export const chainOf = (transport: Transport["Service"]): Chain.Chain | undefined =>
  chains.get(transport);
