import { Context, Duration, Effect, Layer, LayerMap, Option, Stream } from "effect";
import type * as Chain from "../chain/Chain.ts";
import { reader as batched } from "../call/batching/reader.ts";
import { complete } from "../call/complete.ts";
import { Reader } from "../call/Reader.ts";
import { register, silence } from "../internal/chain.ts";
import { checked } from "./checked.ts";
import { closedOf } from "./closed.ts";
import { called, type Connected, given } from "./connector.ts";
import { checking, type Here, hereOf } from "./here.ts";
import { goingTo, nodeOf } from "./nodes.ts";
import { Subscriptions, Transport } from "./service.ts";
import { inContext } from "./streamContext.ts";
import { patient } from "./retries.ts";
import { remade, type Through } from "./through.ts";
import { TransportUnknownChain } from "./unknownChain.ts";
import type { Needs, On, Provides } from "./Transport.ts";

export { TransportUnknownChain } from "./unknownChain.ts";

/** Service: the chains of an app, each transport built once and kept. */
export class Chains extends Context.Service<
  Chains,
  {
    /** The chains of the app, in the order they were given. */
    readonly all: ReadonlyArray<Chain.Chain>;
    /** The transport of a chain, with its `Subscriptions` when it can push. */
    readonly get: (
      chainId: number,
    ) => Effect.Effect<Context.Context<Transport>, TransportUnknownChain>;
  }
>()("@ethect/core/Transport/Chains") {}

/**
 * The check a merged transport makes of its members, for who waits for the chain and sends
 * nothing. It is tried as a request is. Once one member was on the right chain it is done: each
 * of the others is still checked before anything is sent to it.
 */
const checkedOnce = (sent: Through, own: Here): Here => {
  let known = false;
  const here = sent(() => own)("eth_chainId", []);
  return Effect.suspend(() =>
    known ? Effect.void : Effect.tap(here, () => Effect.sync(() => void (known = true))),
  );
};

/**
 * The transport of a chain, as the program is given it. A request that failed is sent again as
 * `Retries` says, and one made after the layer was released fails with that. Its node is asked
 * which chain it is on with the first request, and one on another chain answers none. A
 * transport made of several asks that of each of them, and is not asked again here. The chain
 * of the transport is the one it was given for: nobody asks again, and what reads through it
 * knows what the chain says of itself.
 */
const onChain = (
  chain: Connected<unknown>,
  // Its failure is in no type of a connector: it is the one of a chain with no node.
  transport = chain.transport as Layer.Layer<Transport, TransportUnknownChain, unknown>,
) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const context = yield* Layer.build(transport);
      const inner = Context.get(context, Transport);
      let released = false;
      yield* Effect.addFinalizer(() => Effect.sync(() => void (released = true)));
      /** What is around every call: it is sent again, and it is not once the layer is released. */
      const sent: Through = (request) =>
        patient((method, params) =>
          Effect.suspend(() => (released ? Effect.fail(closedOf(chain)) : request(method, params))),
        );
      const request = sent(inner.request);
      const own = hereOf(inner);
      const { through, here } =
        own === undefined
          ? yield* checked(chain, nodeOf(inner), request)
          : { through: (send: typeof request) => send, here: checkedOnce(sent, own) };
      const service = checking(goingTo({ request: through(request) }, nodeOf(inner)), here);
      register(service, chain);
      const provided = Context.make(Transport, service);
      const pusher = Context.getOption(context as Context.Context<never>, Subscriptions);
      return Option.match(pusher, {
        onNone: () => {
          silence(service);
          return provided;
        },
        onSome: (subscriptions) =>
          Context.add(
            provided,
            Subscriptions,
            checking(
              remade(subscriptions, (call) => through(sent(call))),
              own === undefined ? here : Effect.void,
            ),
          ),
      });
    }),
  );

/**
 * Layer: one chain and its node, with no reader. It is the `Transport` of an app on that chain alone,
 * with `Subscriptions` when it can push. For a program that reads no contract, or one that picks its
 * reader: `Layer.merge(Transport.bare(chain), Call.direct)`.
 *
 * No request is made when the layer is built. The node is asked `eth_chainId` with the first
 * request: one on another chain fails every request. The layer fails with `TransportUnknownChain`
 * when its transport found no URL where it looks for one.
 */
export const bare = <const Entry extends Connected<any, any>>(
  chain: Entry,
): Layer.Layer<Provides<Entry>, TransportUnknownChain, Needs<Entry>> =>
  onChain(given(chain)) as Layer.Layer<Provides<Entry>, TransportUnknownChain, Needs<Entry>>;

/** How calls are read: asked of the reader, which merges them into multicalls by default. */
const reads = Layer.succeed(Reader)(complete(batched));

/** What a chain that was not given fails with. `from` is the layer that has the others. */
const notIn = (from: string, chains: ReadonlyArray<Chain.Chain>, chainId: number) =>
  Effect.fail(
    new TransportUnknownChain({
      chainId,
      message: `No transport was given for chain ${chainId}: ${from} has ${chains.length === 0 ? "no chain" : chains.map(called).join(", ")}`,
    }),
  );

/**
 * Layer: one chain and its node.
 *
 * ```ts
 * const Node = Transport.layer(mainnet.pipe(Transport.http(url))).pipe(
 *   Layer.provide(FetchHttpClient.layer),
 * );
 * ```
 *
 * With no URL, `mainnet.pipe(Transport.http())` asks the node that the chain names.
 *
 * It is `Transport.bare`, and what most programs want beside it. A call run as an effect,
 * `Erc20(USDC).balanceOf(owner)`, asks the reader this layer gives, which batches. The `Chains` it
 * gives have this chain alone, on the same transport: a wallet button that offers the chains of the
 * app takes them from there.
 *
 * No request is made when the layer is built. The node is asked `eth_chainId` with the first
 * request: one on another chain fails every request. The layer fails with `TransportUnknownChain`
 * when its transport found no URL where it looks for one.
 */
export const layer = <const Entry extends Connected<any, any>>(
  chain: Entry,
): Layer.Layer<Provides<Entry> | Chains | Reader, TransportUnknownChain, Needs<Entry>> =>
  Layer.merge(
    reads,
    Layer.effectContext(
      Effect.map(Layer.build(onChain(given(chain))), (transport) =>
        Context.add(transport, Chains, {
          all: [chain],
          get: (chainId) =>
            chainId === chain.id
              ? Effect.succeed(transport)
              : notIn("Transport.layer", [chain], chainId),
        }),
      ),
    ),
  ) as Layer.Layer<Provides<Entry> | Chains | Reader, TransportUnknownChain, Needs<Entry>>;

/**
 * Layer: every chain of an app, each with its node, and the reader that batches. Each transport is
 * built the first time its chain is used, and kept: its node is asked `eth_chainId` with its first
 * request. Of two entries with one id, the last is the chain. `Transport.on(chain)` picks the chain
 * of what it is piped on. It needs what its transports need: an `HttpClient` for those over HTTP.
 */
export const chains = <const Entries extends ReadonlyArray<Connected<any, any>>>(
  entries: Entries,
): Layer.Layer<Chains | Reader, never, Needs<Entries[number]>> =>
  Layer.merge(reads, bareChains(entries));

/** Layer: every chain of an app, as `Transport.chains` gives them, and no reader. */
export const bareChains = <const Entries extends ReadonlyArray<Connected<any, any>>>(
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
          // `get` asks for the chains of the list alone
          const chain = given(byId.get(chainId)!);
          return onChain(chain, Layer.provide(chain.transport, needs));
        },
        { idleTimeToLive: Duration.infinity },
      );
      let released = false;
      yield* Effect.addFinalizer(() => Effect.sync(() => void (released = true)));
      /** The transport of a chain that is used after the layer was released: it says so. */
      const over = (chain: Chain.Chain) =>
        Context.make(Transport, { request: () => Effect.fail(closedOf(chain)) });
      const all = [...byId.values()];
      return Chains.of({
        all,
        get: (chainId) => {
          const chain = byId.get(chainId);
          if (chain === undefined) return notIn("Transport.chains", all, chainId);
          return Effect.suspend(() =>
            released ? Effect.succeed(over(chain)) : Effect.scoped(built.contextEffect(chainId)),
          );
        },
      });
    }),
  ) as Layer.Layer<Chains, never, Needs<Entries[number]>>;

/**
 * Layer: the node of one chain of `Transport.chains`, for a layer that takes a transport, as
 * `Ens.layer` does. It is the transport the rest of the program has on that chain: one node, and
 * reads that leave together. The chain is said by itself or by its id, as for `Transport.on`.
 *
 * No request is made when the layer is built. A chain that is not in the list fails it with
 * `TransportUnknownChain`.
 */
export const fromChains = (
  chain: Chain.Chain | number,
): Layer.Layer<Transport, TransportUnknownChain, Chains> =>
  Layer.effectContext(
    Chains.use((chains) => chains.get(typeof chain === "number" ? chain : chain.id)),
  );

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
 *
 * A chain that is not in the list fails with `TransportUnknownChain`, when it runs and not when it is
 * compiled: `Transport.layer(mainnet)` is a list of one, where `Transport.on(base)` finds nothing.
 */
export const on =
  (chain: Chain.Chain | number) =>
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
