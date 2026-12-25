/**
 * How a transport is told its chain. A connector takes a chain and gives the same chain with
 * a transport: `base.pipe(Transport.http(url))`. Alone it is no layer, so a transport that
 * was not told its chain does not compile where a layer is wanted.
 */
import { Context, type Duration, Effect, Layer } from "effect";
import type * as Chain from "../chain/Chain.ts";
import { type Subscriptions, Transport } from "./service.ts";
import type { Node } from "./timeout.ts";
import type { Connected, Connector } from "./Transport.ts";
import { TransportUnknownChain } from "./unknownChain.ts";
import { named as nameOfUrl, type Url, wrongWith } from "./url.ts";

// Declared in the file of their module, `Transport`.
export type { Connected, Connector } from "./Transport.ts";

/**
 * The node each transport goes to. It is kept by the transport that was built: one layer is built
 * with another URL where a `Config` says another.
 */
const nodes = new WeakMap<Transport["Service"], Node>();

/** Says which node a transport goes to. */
export const goingTo = (transport: Transport["Service"], node: Node): Transport["Service"] => {
  nodes.set(transport, node);
  return transport;
};

/** The layer of a transport, with the node that what it builds goes to. */
export const named = <Provided, E, R>(
  transport: Layer.Layer<Provided, E, R>,
  node: Node,
): Layer.Layer<Provided, E, R> =>
  Layer.tap(transport, (context: Context.Context<any>) =>
    Effect.sync(() => goingTo(Context.get(context, Transport), node)),
  );

const custom: Node = { name: "custom" };

/** The node of a transport that was built. One of your own does not say its name: it is `custom`. */
export const nodeOf = (transport: Transport["Service"]): Node => nodes.get(transport) ?? custom;

/** The same chain, with `transport` in place of any it had. */
export const connect = <R, Provided>(
  chain: Chain.Chain,
  transport: Layer.Layer<Provided, never, R>,
): Connected<R, Provided> =>
  Object.assign(Object.create(Object.getPrototypeOf(chain)) as Chain.Chain, chain, { transport });

/** A chain as a message says it: `Ethereum (chain 1)`. */
export const called = (chain: Chain.Chain): string => `${chain.name} (chain ${chain.id})`;

/** The failure of a chain that has no node, with what to do about it. */
export const nowhereFor = (chain: Chain.Chain, message: string): TransportUnknownChain =>
  new TransportUnknownChain({ chainId: chain.id, message });

/**
 * A chain with no node: its transport is one that fails to be built, with
 * `TransportUnknownChain` and `message`. That failure is in the type of every layer made of a
 * chain, and of no transport.
 */
export const nowhere = <R, Provided>(
  chain: Chain.Chain,
  message: string,
): Connected<R, Provided> => {
  const none: Layer.Layer<any, unknown> = Layer.effectContext(
    Effect.fail(nowhereFor(chain, message)),
  );
  return connect(chain, none as Layer.Layer<Provided>);
};

/**
 * The chain as it was given. The types ask for one that has a transport, and a program whose types
 * nobody checks may give a chain alone: it has no node, and its failure says what to write.
 */
export const given = (chain: Chain.Chain): Connected<any, any> =>
  Layer.isLayer((chain as Partial<Connected<any, any>>).transport)
    ? (chain as Connected<any, any>)
    : nowhere(
        chain,
        `${called(chain)} has no transport. Give it one: chain.pipe(Transport.http(url)), or chain.pipe(Transport.http()) for the node that it names`,
      );

/** What a chain with no node says, for each thing that is wrong with its URL. */
type Refusals = { readonly [Wrong in "absent" | "unreadable"]: string };

/**
 * The chain with the transport of a URL, named by the host of it. The URL is read when the layer is
 * built, and not when a chain is piped in. One that is absent, or that nobody could connect to, is a
 * chain with no node: its failure says what to write, before anything is sent.
 */
const reached = <R, Provided>(
  chain: Chain.Chain,
  url: Url | URL,
  transport: Layer.Layer<Provided, never, R>,
  refusals: Refusals,
  timeout?: Duration.Input,
): Connected<R, Provided> => {
  const checked = Layer.unwrap(
    Effect.suspend(() => {
      const wrong = wrongWith(url);
      return wrong === undefined
        ? Effect.succeed(transport)
        : Effect.fail(nowhereFor(chain, refusals[wrong]));
    }),
  );
  // its failure is in the type of a layer made of a chain, and of no transport
  return connect(chain, named(checked as typeof transport, { name: nameOfUrl(url), timeout }));
};

/** A transport over a URL: `kind` names its function, and the URLs that a chain names for it. */
interface Located {
  readonly kind: "http" | "webSocket";
  /** How its URLs start. */
  readonly schemes: string;
}

/**
 * The connectors of a transport over a URL. `at` is the one of a URL it is given: the types ask for
 * one, and a page reads it from its environment, where it is typed `any`. `own` is the one of the
 * first URL that the chain it is piped into names.
 */
export const located = ({ kind, schemes }: Located) => {
  const verb = `Transport.${kind}`;
  /** The first URL that a chain names for it, or `""`. */
  const ownOf = ({ rpc }: Chain.Chain): string => rpc[kind]?.[0] ?? "";
  return {
    at:
      <R, Provided>(
        url: Url | URL,
        transport: Layer.Layer<Provided, never, R>,
        timeout?: Duration.Input,
      ): Connector<R, Provided> =>
      (chain) => {
        const other =
          ownOf(chain) === "" ? "" : `, or write ${verb}() for the one that the chain names`;
        return reached(
          chain,
          url,
          transport,
          {
            absent: `${verb} was given no URL for ${called(chain)}. Give one${other}.`,
            unreadable: `${verb} was given a URL that cannot be read for ${called(chain)}: it starts with ${schemes}`,
          },
          timeout,
        );
      },
    own:
      <R, Provided>(
        transport: (url: string) => Layer.Layer<Provided, never, R>,
      ): Connector<R, Provided> =>
      (chain) => {
        const url = ownOf(chain);
        return reached(chain, url, transport(url), {
          absent: `${called(chain)} has no URL in its rpc.${kind}. Give one, chain.pipe(${verb}(url))`,
          unreadable: `The first URL in the rpc.${kind} of ${called(chain)} cannot be read: it starts with ${schemes}`,
        });
      },
  };
};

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
