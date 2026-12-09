import { Context, Duration, Effect, Layer, LayerMap, Schema, Stream } from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import type * as Chain from "../chain/Chain.ts";
import { ask } from "../internal/ask.ts";
import { register } from "../internal/chain.ts";
import { chainId as ethChainId } from "../rpc/namespaces/eth/client.ts";
import { type Connected, connect, isConnected } from "./connector.ts";
import * as Http from "./http.ts";
import { Subscriptions, Transport } from "./service.ts";
import { inContext } from "./streamContext.ts";
import type { Needs, On, Provides } from "./Transport.ts";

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
 * A chain that was given no transport, with the one it is reached by: HTTP at its first
 * public URL. A chain with no public URL has no node. Its transport is the one that fails to
 * be built, with `TransportUnknownChain`: `layer` and `chains` say so when the chain is used.
 */
export const publicly = (chain: Chain.Any): Connected<HttpClient.HttpClient> => {
  const [url] = chain.rpc.http;
  if (url !== undefined) return Http.http(url)(chain);
  const none: Layer.Layer<Transport, TransportUnknownChain> = Layer.effectContext(
    Effect.fail(
      new TransportUnknownChain({
        chainId: chain.id,
        message: `Chain ${chain.id} has no transport and no public URL: give it one, as in chain.pipe(Transport.http(url))`,
      }),
    ),
  );
  // Its failure is in the type of every layer made of a chain, and of no transport.
  return connect(chain, none as Layer.Layer<Transport>);
};

/** The transport of a chain: the one it was given, or the one of its public URL. */
const transportOf = (chain: Chain.Any): Layer.Layer<Transport, TransportUnknownChain, unknown> =>
  (isConnected(chain) ? chain : publicly(chain)).transport;

/**
 * A transport as the one of a chain: the node is asked once which chain it is on
 * (`eth_chainId`), and one on another chain is refused. From then on the chain of the
 * transport is the one it was given for: nobody asks again, and what reads through it knows
 * what the chain says of itself.
 */
const onChain = <R>(
  chain: Chain.Any,
  transport: Layer.Layer<Transport, TransportUnknownChain, R>,
) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const context = yield* Layer.build(transport);
      const service = Context.get(context, Transport);
      // A node that cannot be asked is not contradicted: its calls will say that it is away.
      const actual = yield* ask(ethChainId()).pipe(
        Effect.provideService(Transport, service),
        Effect.catch(() => Effect.succeed(chain.id)),
      );
      if (actual !== chain.id) {
        return yield* new TransportUnknownChain({
          chainId: chain.id,
          message: `The transport given for chain ${chain.id} is on chain ${actual}`,
        });
      }
      register(service, chain);
      return context;
    }),
  );

/**
 * One chain, as the `Transport` of an app on that chain alone, with `Subscriptions` when its
 * transport can push. A chain that was given no transport is reached over HTTP, at its first
 * public URL.
 *
 * The node is asked `eth_chainId` when the layer is built: one on another chain fails it with
 * `TransportUnknownChain`.
 */
export const layer = <const Entry extends Chain.Chain | Connected<any, any>>(
  chain: Entry,
): Layer.Layer<Provides<Entry>, TransportUnknownChain, Needs<Entry>> =>
  onChain(chain, transportOf(chain)) as Layer.Layer<
    Provides<Entry>,
    TransportUnknownChain,
    Needs<Entry>
  >;

/**
 * Every chain of an app. A chain that was given no transport is reached over HTTP, at its
 * first public URL. Each transport is built the first time its chain is used, and kept: its
 * node is asked `eth_chainId` then. Of two entries with one id, the last is the chain.
 */
export const chains = <const Entries extends ReadonlyArray<Chain.Chain | Connected<any, any>>>(
  entries: Entries,
): Layer.Layer<Chains, never, Needs<Entries[number]>> =>
  Layer.effect(Chains)(
    Effect.gen(function* () {
      // What the transports need is taken here, where the chains are provided, and not from
      // whoever happens to be the first on a chain.
      const needs = Layer.succeedContext(yield* Effect.context<never>());
      const byId = new Map(entries.map((chain) => [chain.id, chain]));
      const built = yield* LayerMap.make(
        (chainId: number) => {
          const chain = byId.get(chainId)!;
          return onChain(chain, Layer.provide(transportOf(chain), needs));
        },
        { idleTimeToLive: Duration.infinity },
      );
      const given = [...byId.keys()].join(", ");
      return Chains.of({
        get: (chainId) =>
          byId.has(chainId)
            ? Effect.scoped(built.contextEffect(chainId))
            : Effect.fail(
                new TransportUnknownChain({
                  chainId,
                  message: `No transport was given for chain ${chainId}: Transport.chains has ${given}`,
                }),
              ),
      });
    }),
  ) as Layer.Layer<Chains, never, Needs<Entries[number]>>;

// Declared in the file of their module, `Transport`.
export type { Needs, On, Provides } from "./Transport.ts";

// What `on` is given, as its body reads it: something that needs a transport.
type Inside = Stream.Stream<unknown, unknown, Transport>;
type InsideEffect = Effect.Effect<unknown, unknown, Transport>;

/**
 * Says which chain a part of a program is on: its node is the `Transport` of everything
 * inside. Reads go to it, and a send asks the wallet to be on that chain. The chain is said
 * by itself or by its id: only the id is read, and its transport is the one `Transport.chains`
 * was given.
 */
export const on =
  (chain: Chain.Any | number) =>
  <Self extends Effect.Effect<any, any, any> | Stream.Stream<any, any, any>>(
    self: Self,
  ): On<Self> => {
    const chainId = typeof chain === "number" ? chain : chain.id;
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
