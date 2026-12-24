/**
 * How a transport is told its chain. A connector takes a chain and gives the same chain with
 * a transport: `base.pipe(Transport.http(url))`. Alone it is no layer, so a transport that
 * was not told its chain does not compile where a layer is wanted.
 */
import type { Layer } from "effect";
import type * as Chain from "../chain/Chain.ts";
import type { Subscriptions, Transport } from "./service.ts";
import type { Connected, Connector } from "./Transport.ts";

// Declared in the file of their module, `Transport`.
export type { Connected, Connector } from "./Transport.ts";

/** Where each transport goes, as a failure or a member of a merged transport names it. */
const names = new WeakMap<Layer.Layer<never, any, any>, string>();

/** A transport with the name of where it goes: a host, never a secret. */
export const named = <Transports extends Layer.Layer<never, any, any>>(
  transport: Transports,
  name: string,
): Transports => {
  names.set(transport, name);
  return transport;
};

/** The name of the transport of a chain. One of your own has none: it is `custom`. */
export const nameOf = (chain: Connected<any, any>): string =>
  names.get(chain.transport) ?? "custom";

/** Whether a chain was given a transport. One that was not is reached at its public URL. */
export const isConnected = (chain: Chain.Any): chain is Connected<unknown, Transport> =>
  chain.transport !== undefined;

/** The same chain, with `transport` in place of any it had. */
export const connect = <R, Provided>(
  chain: Chain.Any,
  transport: Layer.Layer<Provided, never, R>,
): Connected<R, Provided> =>
  Object.assign(Object.create(Object.getPrototypeOf(chain)) as Chain.Any, chain, { transport });

/**
 * Transport: a layer of your own, such as a transport you wrote or the mock of a test. The layer
 * provides `Transport`, and `Subscriptions` too when it can push.
 *
 * The chain is not given to the layer: the layer is one node, and `Transport.layer` or
 * `Transport.chains` checks that the node is on the chain it is piped into.
 */
export const fromLayer: {
  <R>(
    transport: Layer.Layer<Transport | Subscriptions, never, R>,
  ): Connector<R, Transport | Subscriptions>;
  <R>(transport: Layer.Layer<Transport, never, R>): Connector<R>;
} =
  <R, Provided>(transport: Layer.Layer<Provided, never, R>): Connector<R, Provided> =>
  (chain) =>
    connect(chain, transport);
