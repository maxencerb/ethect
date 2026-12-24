/**
 * How a transport is told its chain. A connector takes a chain and gives the same chain with
 * a transport: `base.pipe(Transport.http(url))`. Alone it is no layer, so a transport that
 * was not told its chain does not compile where a layer is wanted.
 */
import { Effect, Layer } from "effect";
import type * as Chain from "../chain/Chain.ts";
import type { Subscriptions, Transport } from "./service.ts";
import type { Connected, Connector } from "./Transport.ts";
import { TransportUnknownChain } from "./unknownChain.ts";
import { named as nameOfUrl, reveal, type Url } from "./url.ts";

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
 * A chain with no node: its transport is one that fails to be built, with
 * `TransportUnknownChain` and `message`. That failure is in the type of every layer made of a
 * chain, and of no transport.
 */
export const nowhere = <R, Provided>(chain: Chain.Any, message: string): Connected<R, Provided> => {
  const none: Layer.Layer<any, unknown> = Layer.effectContext(
    Effect.fail(new TransportUnknownChain({ chainId: chain.id, message })),
  );
  return connect(chain, none as Layer.Layer<Provided>);
};

/**
 * The connector of the transport of a URL, named by the host of it. The types ask for a URL.
 * A page reads one from its environment, where it is typed `any` and may be absent: the chain
 * then has no node, and its failure says what to write. `verb` is the function that was given
 * the URL.
 */
export const located =
  <R, Provided>(
    verb: string,
    url: Url | URL,
    transport: Layer.Layer<Provided, never, R>,
  ): Connector<R, Provided> =>
  (chain) =>
    reveal(url)
      ? connect(chain, named(transport, nameOfUrl(url)))
      : nowhere(
          chain,
          `${verb} was given no URL for chain ${chain.id}. Leave the transport out to use the public node of the chain: url ? chain.pipe(${verb}(url)) : chain`,
        );

/**
 * A layer of your own as a connector: a transport you wrote, or the mock of a test. The layer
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
