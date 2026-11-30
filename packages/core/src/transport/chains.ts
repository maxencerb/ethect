import { Context, Data, type Effect, type Layer, type Stream } from "effect";
import { todo, todoLayer } from "../internal/todo.ts";
import type { Transport } from "./service.ts";

/** A chain the program has no node for, or a node that is not on the chain it was given for. */
export class UnknownChain extends Data.TaggedError("UnknownChain")<{
  readonly chainId: number;
  readonly message: string;
}> {}

/** Several chains, each transport built once and kept. */
export class Chains extends Context.Service<
  Chains,
  {
    /** The transport of a chain, with its `Subscriptions` when it can push. */
    readonly get: (chainId: number) => Effect.Effect<Context.Context<Transport>, UnknownChain>;
  }
>()("@ethect/core/Transport/Chains") {}

/**
 * Every chain of an app, each with its node. The key is the chain id: it is known without
 * asking the node. Each transport is built the first time it is used, and kept.
 */
export const chains: <
  const Transports extends Readonly<Record<number, Layer.Layer<Transport, never, any>>>,
>(
  transports: Transports,
) => Layer.Layer<Chains, never, Layer.Services<Transports[keyof Transports & number]>> = () =>
  todoLayer("Transport.chains");

/** An effect or a stream, on one of the chains. */
export type On<Self> =
  Self extends Stream.Stream<infer A, infer E, infer R>
    ? Stream.Stream<A, E | UnknownChain, Exclude<R, Transport> | Chains>
    : Self extends Effect.Effect<infer A, infer E, infer R>
      ? Effect.Effect<A, E | UnknownChain, Exclude<R, Transport> | Chains>
      : never;

/**
 * Says which chain a part of a program is on: its node is the `Transport` of everything
 * inside. Reads go to it, and a send asks the wallet to be on that chain.
 */
export const on: (
  chainId: number,
) => <Self extends Effect.Effect<any, any, any> | Stream.Stream<any, any, any>>(
  self: Self,
) => On<Self> = () => () => todo("Transport.on") as never;
