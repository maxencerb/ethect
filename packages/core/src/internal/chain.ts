/**
 * The chain each transport was given for. `Transport.layer` and `Transport.chains` say it
 * when they build a transport, and what is asked of that transport reads it here: its id
 * without a request, where its Multicall3 is, how often its blocks come.
 *
 * It is kept by the transport itself, the object that sends the requests. A transport that
 * wraps another one is another object: nothing is known of its chain, and it is asked.
 */
import type * as Chain from "../chain/Chain.ts";
import type { Transport } from "../transport/service.ts";

const chains = new WeakMap<Transport["Service"], Chain.Chain>();

/** Says which chain a transport is on, once its node was checked against it. */
export const register = (transport: Transport["Service"], chain: Chain.Chain): void => {
  chains.set(transport, chain);
};

/** The chain a transport was given for. None for a transport provided on its own. */
export const chainOf = (transport: Transport["Service"]): Chain.Chain | undefined =>
  chains.get(transport);
