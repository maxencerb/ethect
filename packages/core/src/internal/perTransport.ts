/** What is held for a transport, and made at its first use. */
import type { Transport } from "../transport/service.ts";

/** Gives each transport its own: made when it is first asked for, and gone with the transport. */
export const perTransport = <A extends object>(
  make: (transport: Transport["Service"]) => A,
): ((transport: Transport["Service"]) => A) => {
  const made = new WeakMap<Transport["Service"], A>();
  return (transport) => {
    let own = made.get(transport);
    if (own === undefined) made.set(transport, (own = make(transport)));
    return own;
  };
};
