import { Context, Duration, Effect, Layer, LayerMap, Schema, Stream } from "effect";
import { ask } from "../internal/ask.ts";
import { register } from "../internal/chainId.ts";
import { chainId as ethChainId } from "../rpc/namespaces/eth/client.ts";
import { Subscriptions, Transport } from "./service.ts";
import { inContext } from "./streamContext.ts";
import type { On } from "./Transport.ts";

/**
 * A chain the program has no node for, or a node that is not on the chain it was given for.
 * Exported as `Transport.UnknownChain`. The class is its Schema.
 */
export class TransportUnknownChain extends Schema.TaggedError<TransportUnknownChain>()(
  "TransportUnknownChain",
  { chainId: Schema.Number, message: Schema.String },
) {
  /** Checks nothing: with fields of their types, `new` never throws. */
  constructor(
    fields: { readonly chainId: number; readonly message: string },
    options?: Schema.MakeOptions,
  ) {
    super(fields, { ...options, disableChecks: true });
  }
}

/** Several chains, each transport built once and kept. */
export class Chains extends Context.Service<
  Chains,
  {
    /** The transport of a chain, with its `Subscriptions` when it can push. */
    readonly get: (
      chainId: number,
    ) => Effect.Effect<Context.Context<Transport>, TransportUnknownChain>;
  }
>()("@ethect/core/Transport/Chains") {}

/**
 * A transport as the one of a chain: the node is asked once which chain it is on
 * (`eth_chainId`), and one on another chain is refused. From then on the chain of the
 * transport is the one it was given for, and nobody asks again.
 */
const onChain = <R>(chainId: number, transport: Layer.Layer<Transport, never, R>) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const context = yield* Layer.build(transport);
      const service = Context.get(context, Transport);
      // A node that cannot be asked is not contradicted: its calls will say that it is away.
      const actual = yield* ask(ethChainId()).pipe(
        Effect.provideService(Transport, service),
        Effect.catch(() => Effect.succeed(chainId)),
      );
      if (actual !== chainId) {
        return yield* new TransportUnknownChain({
          chainId,
          message: `The transport given for chain ${chainId} is on chain ${actual}`,
        });
      }
      register(service, chainId);
      return context;
    }),
  );

/**
 * Every chain of an app, each with its node. The key is the chain id: it is known without
 * asking the node. Each transport is built the first time it is used, and kept.
 */
export const chains = <
  const Transports extends Readonly<Record<number, Layer.Layer<Transport, never, any>>>,
>(
  transports: Transports,
): Layer.Layer<Chains, never, Layer.Services<Transports[keyof Transports & number]>> =>
  Layer.effect(Chains)(
    Effect.gen(function* () {
      // What the transports need is taken here, where the chains are provided, and not from
      // whoever happens to be the first on a chain.
      const needs = Layer.succeedContext(yield* Effect.context<never>());
      const built = yield* LayerMap.make(
        (chainId: number) => onChain(chainId, Layer.provide(transports[chainId]!, needs)),
        { idleTimeToLive: Duration.infinity },
      );
      const given = Object.keys(transports).join(", ");
      return Chains.of({
        get: (chainId) =>
          Object.hasOwn(transports, chainId)
            ? Effect.scoped(built.contextEffect(chainId))
            : Effect.fail(
                new TransportUnknownChain({
                  chainId,
                  message: `No transport was given for chain ${chainId}: Transport.chains has ${given}`,
                }),
              ),
      });
    }),
  );

// Declared in the file of its module, `Transport`.
export type { On } from "./Transport.ts";

// What `on` is given, as its body reads it: something that needs a transport.
type Inside = Stream.Stream<unknown, unknown, Transport>;
type InsideEffect = Effect.Effect<unknown, unknown, Transport>;

/**
 * Says which chain a part of a program is on: its node is the `Transport` of everything
 * inside. Reads go to it, and a send asks the wallet to be on that chain.
 */
export const on =
  (chainId: number) =>
  <Self extends Effect.Effect<any, any, any> | Stream.Stream<any, any, any>>(
    self: Self,
  ): On<Self> => {
    // What is inside sees the transport of this chain and what it pushes with, and nothing
    // of a transport from outside: one that cannot push hides the `Subscriptions` of another.
    const inside = Chains.use((chains) => chains.get(chainId)).pipe(
      Effect.map(
        (transport) => (outside: Context.Context<never>) =>
          Context.merge(Context.omit(Subscriptions)(outside), transport),
      ),
    );
    const onIt = Stream.isStream(self)
      ? Stream.unwrap(Effect.map(inside, (provide) => inContext(provide)(self as Inside)))
      : Effect.flatMap(inside, (provide) => Effect.updateContext(self as InsideEffect, provide));
    return onIt as On<Self>;
  };
