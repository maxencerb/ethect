/**
 * A transport made of others, for one chain: what `Transport.custom`, `Transport.fallback`,
 * `Transport.weighted`, `Transport.wrap` and `Transport.wrapSubscriptions` are all written
 * with.
 *
 * ```text
 * built              every member, with the transport made of them, and closed with it
 * a request          goes where the strategy sends it
 * the first use of   its chain is checked: one on another chain serves no request. A wrap
 * a member           asks nothing: whoever holds it checks it, through it
 * subscriptions      of several members: held by the first one that can push, then by the
 *                    next one when its connection is lost
 * ```
 */
import { Context, Effect, Layer, Option } from "effect";
import type * as Chain from "../chain/Chain.ts";
import { checked } from "./checked.ts";
import { type Connected, connect, nameOf, named } from "./connector.ts";
import { heldBy, onceHere } from "./held.ts";
import { hereBy } from "./here.ts";
import { type Error, Subscriptions, Transport } from "./service.ts";
import type { Connector, Member, Needs, ProvidesSome, Request } from "./Transport.ts";

// Declared in the file of their module, `Transport`.
export type { Connector, Member, Needs, ProvidesSome, Request } from "./Transport.ts";

/** What a transport made of others is, once its members are built. */
export interface Assembled {
  /** How its requests are sent. */
  readonly request: (request: Request) => Effect.Effect<unknown, Error>;
  /** What it pushes with. A transport with none has no `Subscriptions`. */
  readonly subscriptions: Subscriptions["Service"] | undefined;
}

/**
 * One transport for `chain`, made of the transports of `members`. They are built with it and
 * closed with it, and `assemble` says what is made of them: it runs once, when the transport
 * is built, with the `Transport` of each and with the `Subscriptions` of those that can push.
 * What it needs is needed by the transport, and what it opens is closed with it.
 */
export const assembled = <R>(
  chain: Chain.Any,
  members: ReadonlyArray<Connected<any, any>>,
  name: string,
  assemble: (
    transports: ReadonlyArray<Transport["Service"]>,
    // of each, in the same order: `undefined` for one that cannot push
    pushers: ReadonlyArray<Subscriptions["Service"] | undefined>,
  ) => Effect.Effect<Assembled, never, R>,
): Connected<any, any> => {
  const transport = Layer.effectContext(
    Effect.gen(function* () {
      const built = yield* Effect.forEach(members, (each) =>
        Layer.build(each.transport as Layer.Layer<Transport>),
      );
      const { request, subscriptions } = yield* assemble(
        built.map((context) => Context.get(context, Transport)),
        built.map((context) =>
          Option.getOrUndefined(
            Context.getOption(context as Context.Context<never>, Subscriptions),
          ),
        ),
      );
      const requests = Context.make(Transport, {
        request: (method, params) => request({ method, params }),
      });
      return subscriptions === undefined
        ? requests
        : Context.add(requests, Subscriptions, subscriptions);
    }),
  );
  return connect(chain, named(transport, name));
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
    const names = connected.map(nameOf);
    return assembled(chain, connected, `${kind}(${names.join(", ")})`, (built, pushers) =>
      Effect.sync(() => {
        // Each member is checked against the chain, the first time it is used.
        const through = built.map((transport, index) =>
          checked(chain, names[index]!, transport.request),
        );
        const pushing = pushers.flatMap((pusher, index) =>
          pusher === undefined ? [] : [onceHere(pusher, hereBy(through[index]!))],
        );
        return {
          request: strategy(
            built.map((transport, index): Member => {
              const send = through[index]!(transport.request);
              return {
                index,
                name: names[index]!,
                request: ({ method, params }) => send(method, params),
              };
            }),
          ),
          // A merged transport that has no member to push with has no `Subscriptions`.
          subscriptions: pushing.length === 0 ? undefined : heldBy(pushing),
        };
      }),
    ) as unknown as ReturnType<
      Connector<Needs<ReturnType<Members[number]>>, ProvidesSome<Members>>
    >;
  };
