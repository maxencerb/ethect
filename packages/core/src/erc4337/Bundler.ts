/**
 * The bundler of a program: the server that takes the operations of smart accounts, checks them
 * and puts them in blocks. It is given as a node is, with its own URL:
 *
 * ```ts
 * Bundler.layer(base.pipe(Transport.http(bundlerUrl)))
 * ```
 */
import { Context, Effect, Layer } from "effect";
import * as Transport from "../transport/service.ts";
import { bare, type TransportUnknownChain } from "../transport/chains.ts";
import type { Connected } from "../transport/connector.ts";
import { discovered } from "./bundler/fees.ts";
import { Bundler } from "./bundler/service.ts";
import type * as UserOperation from "./UserOperation.ts";

export { ask, Bundler } from "./bundler/service.ts";
export { nodeFees, pimlicoFees, rundlerFees } from "./bundler/fees.ts";

/** What an operation pays per gas, asked of the bundler or of the node. */
export type Fees = Effect.Effect<
  UserOperation.Fees,
  Transport.Error,
  Bundler | Transport.Transport
>;

/** How a bundler is used. */
export interface Options {
  /**
   * What an operation pays per gas. Default: what the bundler says it takes, in the way of Alto
   * (`pimlicoFees`), else in that of Rundler (`rundlerFees`), else what the node suggests
   * (`nodeFees`).
   */
  readonly fees?: Fees;
}

/**
 * A bundler, from the chain it serves and how it is reached. Any connector is one for a bundler:
 * `Transport.http`, with its retries and its headers, or a fallback over two of them.
 *
 * Nothing is sent when the layer is built. The bundler is asked `eth_chainId` with its first
 * request: one on another chain fails every request. The layer fails with `TransportUnknownChain`
 * for a chain that has no URL.
 *
 * ```text
 * service   gives Bundler, from what the connector needs
 * RPC       eth_chainId, to the bundler
 * ```
 */
export const layer = <R>(
  chain: Connected<R>,
  options: Options = {},
): Layer.Layer<Bundler, TransportUnknownChain, R> =>
  Layer.effect(Bundler)(
    Effect.map(Layer.build(bare(chain)), (built) => ({
      transport: Context.get(built, Transport.Transport),
      chainId: chain.id,
      fees: options.fees ?? discovered(),
    })),
  );
