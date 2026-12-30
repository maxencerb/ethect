/**
 * The node each transport goes to. It is kept by the transport that was built, the object that sends
 * the requests: one layer is built with another URL where a `Config` says another.
 */
import type { Transport } from "./service.ts";
import type { Node } from "./timeout.ts";

const nodes = new WeakMap<Transport["Service"], Node>();

/** Says which node a transport goes to, beside what is known of it already. */
export const goingTo = (transport: Transport["Service"], node: Node): Transport["Service"] => {
  nodes.set(transport, { ...nodes.get(transport), ...node });
  return transport;
};

const custom: Node = { name: "custom" };

/** The node of a transport that was built. One of your own does not say its name: it is `custom`. */
export const nodeOf = (transport: Transport["Service"]): Node => nodes.get(transport) ?? custom;
