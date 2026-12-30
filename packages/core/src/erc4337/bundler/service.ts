/** The service of a bundler, and how it is asked. */
import { Context, Effect } from "effect";
import { Transport } from "../../transport/service.ts";
import type { Fees } from "../Bundler.ts";

/**
 * What takes the operations of smart accounts and puts them in blocks (ERC-4337). It has a
 * transport of its own, even when one server answers both a bundler's requests and a node's.
 */
export class Bundler extends Context.Service<
  Bundler,
  {
    /** How it is reached. */
    readonly transport: Transport["Service"];
    /** The chain its operations run on. */
    readonly chainId: number;
    /** What an operation pays per gas, when nothing else is said. */
    readonly fees: Fees;
  }
>()("@ethect/core/erc4337/Bundler") {}

/**
 * Asks the bundler for what it is piped on, and not the node:
 * `BundlerRpc.supportedEntryPoints().pipe(Bundler.ask)`.
 */
export const ask = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, Exclude<R, Transport> | Bundler> =>
  Effect.flatMap(Bundler, ({ transport }) => Effect.provideService(effect, Transport, transport));
