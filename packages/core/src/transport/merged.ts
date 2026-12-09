/**
 * A transport made of others, for one chain: what `Transport.custom`, `Transport.fallback`,
 * `Transport.weighted`, `Transport.wrap` and `Transport.wrapSubscriptions` are all written
 * with.
 *
 * ```text
 * built              every member, with the transport made of them, and closed with it
 * a request          goes where the strategy sends it
 * the first use of   eth_chainId, until the member answers: one on another chain serves no
 * a member           request. A wrap asks nothing: whoever holds it checks it, through it
 * subscriptions      of several members: held by the first one that can push, then by the
 *                    next one when its connection is lost
 * ```
 */
import { Context, Deferred, Effect, Layer, Option, Result } from "effect";
import type * as Chain from "../chain/Chain.ts";
import { TransportError } from "../errors/TransportError.ts";
import { ask } from "../internal/ask.ts";
import { chainId as ethChainId } from "../rpc/namespaces/eth/client.ts";
import { TransportUnknownChain } from "./chains.ts";
import { type Connected, connect, nameOf, named } from "./connector.ts";
import { heldBy } from "./held.ts";
import { type Error, Subscriptions, Transport } from "./service.ts";
import type { Connector, Member, Needs, Provides, Request } from "./Transport.ts";

// Declared in the file of their module, `Transport`.
export type { Connector, Member, Needs, Provides, Request } from "./Transport.ts";

/** The failures of members that are on another chain than the one they were given for. */
const mismatches = new WeakSet<Error>();

/**
 * Whether a failure says that a member is on another chain. Such a member is a mistake in
 * what the program was given, and no failure of a node: a request never moves on from it.
 */
export const isMismatch = (error: Error): boolean => mismatches.has(error);

/**
 * A request has one failure type, a transport's: the mismatch is a `TransportError` whose
 * `cause` is the `TransportUnknownChain`.
 */
const mismatch = (chain: Chain.Any, name: string, actual: number): TransportError => {
  const message = `The transport ${name} given for chain ${chain.id} is on chain ${actual}`;
  const error = new TransportError({
    reason: { _tag: "Unreachable" },
    message,
    cause: new TransportUnknownChain({ chainId: chain.id, message }),
  });
  mismatches.add(error);
  return error;
};

/** A member, from the transport it was built into. */
const memberOf = (
  chain: Chain.Any,
  index: number,
  name: string,
  transport: Transport["Service"],
): Member => {
  /** Whether the member said its chain, or said that it cannot: it is not asked again. */
  let checked = false;
  /** The chain the member is on, where it said another one than the chain it was given for. */
  let other: number | undefined;
  /** The one question, for all who are first together. */
  let asking: Effect.Effect<Result.Result<number, Error>> | undefined;

  const check = Effect.suspend(() => {
    if (asking !== undefined) return asking;
    const answer = Deferred.makeUnsafe<Result.Result<number, Error>>();
    asking = Deferred.await(answer);
    // The question is no caller's own: one who gives up does not take the answer from the others.
    return ask(ethChainId()).pipe(
      Effect.provideService(Transport, transport),
      Effect.result,
      Effect.flatMap((said) => {
        if (Result.isSuccess(said)) {
          checked = true;
          if (said.success !== chain.id) other = said.success;
        } else if (said.failure._tag === "RpcError") {
          // It was reached and cannot say its chain: it is not contradicted.
          checked = true;
        } else {
          // It was not reached: the next use asks again.
          asking = undefined;
        }
        return Deferred.succeed(answer, said);
      }),
      Effect.forkDetach,
      Effect.andThen(Deferred.await(answer)),
    );
  });

  const send = ({ method, params }: Request) =>
    other !== undefined && method !== "eth_chainId"
      ? Effect.fail(mismatch(chain, name, other))
      : transport.request(method, params);

  return {
    index,
    name,
    request: (request) =>
      Effect.suspend(() => {
        if (checked) return send(request);
        return Effect.flatMap(check, (said) => {
          // The question was the request: its answer is the one the member gave.
          if (request.method === "eth_chainId") {
            return Result.isSuccess(said)
              ? Effect.succeed(`0x${said.success.toString(16)}`)
              : Effect.fail(said.failure);
          }
          // A member that was not reached is not asked a second thing.
          return checked
            ? send(request)
            : Effect.fail((said as Result.Failure<number, Error>).failure);
        });
      }),
  };
};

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
    pushers: ReadonlyArray<Subscriptions["Service"]>,
  ) => Effect.Effect<Assembled, never, R>,
): Connected<any, any> => {
  const transport = Layer.effectContext(
    Effect.gen(function* () {
      const built = yield* Effect.forEach(members, (each) =>
        Layer.build(each.transport as Layer.Layer<Transport>),
      );
      const { request, subscriptions } = yield* assemble(
        built.map((context) => Context.get(context, Transport)),
        built.flatMap((context) =>
          Option.toArray(Context.getOption(context as Context.Context<never>, Subscriptions)),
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
  ): Connector<Needs<ReturnType<Members[number]>>, Provides<ReturnType<Members[number]>>> =>
  (chain) => {
    const connected = members.map((member) => member(chain));
    const names = connected.map(nameOf);
    return assembled(chain, connected, `${kind}(${names.join(", ")})`, (built, pushers) =>
      Effect.sync(() => ({
        // Each member is checked against the chain, the first time it is used.
        request: strategy(
          built.map((transport, index) => memberOf(chain, index, names[index]!, transport)),
        ),
        // A merged transport that has no member to push with has no `Subscriptions`.
        subscriptions: pushers.length === 0 ? undefined : heldBy(pushers),
      })),
    ) as unknown as ReturnType<
      Connector<Needs<ReturnType<Members[number]>>, Provides<ReturnType<Members[number]>>>
    >;
  };
