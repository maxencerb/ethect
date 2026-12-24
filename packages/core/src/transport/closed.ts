import type * as Chain from "../chain/Chain.ts";
import { TransportError } from "../errors/TransportError.ts";

/**
 * The failure of a request made after the layer of its transport was released: by a fiber that
 * outlives the program the layer was provided to. `what` is the transport, and `why` when.
 */
export const closed = (what: string, why: string): TransportError =>
  new TransportError({
    reason: { _tag: "Closed" },
    message: `${what} is closed: the layer it comes from was released ${why}`,
  });

/** The failure of a request over the transport of a chain, once it is closed. */
export const closedOf = (chain: Chain.Any): TransportError =>
  closed(`The transport of ${chain.name}`, "before this request");
