/**
 * A transport made of others, for one chain: what `Transport.routed`, `Transport.fallback`,
 * `Transport.weighted`, `Transport.wrap` and `Transport.wrapSubscriptions` are all written
 * with.
 *
 * ```text
 * built              every member, with the transport made of them, and closed with it
 * a request          goes where the strategy sends it. A question that one member alone can
 *                    answer goes to each: ofOne.ts. A filter says which member made it: filters.ts
 * the first use of   its chain is checked: one on another chain serves no request. A wrap
 * a member           asks nothing: whoever holds it checks it, through it. One that is made of
 *                    several checks its own, and is not checked again
 * subscriptions      of several members: held by the first one that can push, then by the
 *                    next one when its connection is lost
 * ```
 */
import { Context, Effect, Layer, Option, type Scope } from "effect";
import type * as Chain from "../chain/Chain.ts";
import { checked } from "./checked.ts";
import { type Connected, connect } from "./connector.ts";
import { marking } from "./filters.ts";
import { gated, heldBy } from "./held.ts";
import { checking, type Here, hereOf } from "./here.ts";
import { goingTo, nodeOf } from "./nodes.ts";
import { askEach, OfOne } from "./ofOne.ts";
import { type Error, Subscriptions, Transport } from "./service.ts";
import { remade } from "./through.ts";
import type { Node } from "./timeout.ts";
import type { Connector, Member, Needs, ProvidesSome, Request } from "./Transport.ts";

// Declared in the file of their module, `Transport`.
export type { Connector, Member, Needs, ProvidesSome, Request } from "./Transport.ts";

/** What a transport made of others is, once its members are built. */
export interface Assembled {
  /** How its requests are sent. */
  readonly request: (request: Request) => Effect.Effect<unknown, Error>;
  /** What it pushes with. A transport with none has no `Subscriptions`. */
  readonly subscriptions: Subscriptions["Service"] | undefined;
  /** Its check, where it makes one. */
  readonly here?: Here | undefined;
}

/** The same, with the node it goes to: each of its members was built, and has its name. */
interface Placed extends Assembled {
  readonly node: Node;
}

/**
 * One transport for `chain`, made of the transports of `members`. They are built with it and
 * closed with it, and `assemble` says what is made of them: it runs once, when the transport
 * is built, with the `Transport` of each and with the `Subscriptions` of those that can push.
 * What it needs is needed by the transport, and what it opens is closed with it.
 */
export const assembled = <R>(
  chain: Chain.Chain,
  members: ReadonlyArray<Connected<any, any>>,
  assemble: (
    transports: ReadonlyArray<Transport["Service"]>,
    // of each, in the same order: `undefined` for one that cannot push
    pushers: ReadonlyArray<Subscriptions["Service"] | undefined>,
  ) => Effect.Effect<Placed, never, R | Scope.Scope>,
): Connected<any, any> => {
  const transport = Layer.effectContext(
    Effect.gen(function* () {
      const built = yield* Effect.forEach(members, (each) =>
        Layer.build(each.transport as Layer.Layer<Transport>),
      );
      const { node, request, subscriptions, here } = yield* assemble(
        built.map((context) => Context.get(context, Transport)),
        built.map((context) =>
          Option.getOrUndefined(
            Context.getOption(context as Context.Context<never>, Subscriptions),
          ),
        ),
      );
      const service = goingTo({ request: (method, params) => request({ method, params }) }, node);
      const requests = Context.make(
        Transport,
        here === undefined ? service : checking(service, here),
      );
      return subscriptions === undefined
        ? requests
        : Context.add(requests, Subscriptions, subscriptions);
    }),
  );
  return connect(chain, transport);
};

/**
 * How the requests of a merged transport are sent. It is called once, when the transport is
 * built: what it remembers of its members lives as long as the transport.
 */
export type Strategy = (
  members: ReadonlyArray<Member>,
) => (request: Request) => Effect.Effect<unknown, Error>;

/**
 * A connector over several: the members are built into one transport, whose requests go
 * where `strategy` sends them. `kind` is the first word of its name.
 */
export const merged =
  <const Members extends ReadonlyArray<Connector<any, any>>>(
    kind: string,
    members: Members,
    strategy: Strategy,
  ): Connector<Needs<ReturnType<Members[number]>>, ProvidesSome<Members>> =>
  (chain) => {
    const connected = members.map((member) => member(chain));
    return assembled(chain, connected, (built, pushers) =>
      Effect.gen(function* () {
        // `built`, `pushers`, `nodes` and `checks` have one item for each member, in the same order
        const nodes = built.map(nodeOf);
        // Each member is checked against the chain, the first time it is used.
        const checks = yield* Effect.forEach(built, (transport, index) => {
          const own = hereOf(transport);
          return own === undefined
            ? checked(chain, nodes[index]!, transport.request)
            : Effect.succeed({
                through: (send: typeof transport.request) => send,
                // a wallet says so for what it pushes: see `provider.ts`
                here: (pushers[index] && hereOf(pushers[index])) ?? own,
              });
        });
        const pushing = pushers.flatMap((pusher, index) => {
          if (pusher === undefined) return [];
          const { through, here } = checks[index]!;
          return [gated(remade(pusher, through), here)];
        });
        /** The members, each asked as `request` says. */
        const members = (request: (index: number) => Member["request"]) => {
          const list = checks.map(({ here }, index) =>
            checking({ index, name: nodes[index]!.name, request: request(index) }, here),
          );
          const send = strategy(list);
          return (request: Request) => {
            // the route is asked where a request goes once, as the request is made
            const sent = send(request);
            return Effect.flatMap(OfOne, (question) =>
              question?.method === request.method ? askEach(list, request, question) : sent,
            );
          };
        };
        return {
          node: {
            name: `${kind}(${nodes.map(({ name }) => name).join(", ")})`,
            // whichever of them answered
            clean: (answer, call) =>
              nodes.reduce((said, { clean }) => clean?.(said, call) ?? said, answer),
          },
          request: members((index) => {
            const send = checks[index]!.through(built[index]!.request);
            return marking(index, ({ method, params }) => send(method, params));
          }),
          // Nothing is sent: whichever member a request would go to is on the right chain.
          here: Effect.asVoid(
            members((index) => () => checks[index]!.here)({ method: "eth_chainId", params: [] }),
          ),
          // A merged transport that has no member to push with has no `Subscriptions`.
          subscriptions: pushing.length === 0 ? undefined : heldBy(pushing),
        };
      }),
    ) as unknown as ReturnType<
      Connector<Needs<ReturnType<Members[number]>>, ProvidesSome<Members>>
    >;
  };
