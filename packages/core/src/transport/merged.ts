/**
 * Several transports for one chain, as one: what `Transport.custom`, `Transport.fallback` and
 * `Transport.weighted` are all written with.
 *
 * ```text
 * built              every member, with the merged transport, and closed with it
 * a request          goes where the strategy sends it
 * the first use of   eth_chainId, until the member answers: one on another chain serves no
 * a member           request
 * subscriptions      held by the first member that can push, then by the next one when its
 *                    connection is lost
 * ```
 */
import { Context, Deferred, Effect, Layer, Option, Result } from "effect";
import type * as Chain from "../chain/Chain.ts";
import { TransportError } from "../errors/TransportError.ts";
import { ask } from "../internal/ask.ts";
import { chainId as ethChainId } from "../rpc/namespaces/eth/client.ts";
import { TransportUnknownChain } from "./chains.ts";
import { connect, nameOf, named } from "./connector.ts";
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
const mismatch = (chain: Chain.Chain, name: string, actual: number): TransportError => {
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
  chain: Chain.Chain,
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
    const transport = Layer.effectContext(
      Effect.gen(function* () {
        const built = yield* Effect.forEach(connected, (each) =>
          Layer.build(each.transport as Layer.Layer<Transport>),
        );
        const send = strategy(
          built.map((context, index) =>
            memberOf(chain, index, names[index]!, Context.get(context, Transport)),
          ),
        );
        const requests = Context.make(Transport, {
          request: (method, params) => send({ method, params }),
        });
        const pushers = built.flatMap((context) =>
          Option.toArray(Context.getOption(context as Context.Context<never>, Subscriptions)),
        );
        // A merged transport that has no member to push with has no `Subscriptions`.
        return pushers.length === 0
          ? requests
          : Context.add(requests, Subscriptions, heldBy(pushers));
      }),
    );
    return connect(
      chain,
      named(transport, `${kind}(${names.join(", ")})`),
    ) as unknown as ReturnType<
      Connector<Needs<ReturnType<Members[number]>>, Provides<ReturnType<Members[number]>>>
    >;
  };
