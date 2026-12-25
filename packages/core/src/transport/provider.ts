import {
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Exit,
  identity,
  Layer,
  LogLevel,
  Option,
  PubSub,
  Result,
  Schedule,
  Schema,
  Scope,
  Stream,
} from "effect";
import type * as Eip1193 from "./Eip1193.ts";
import { mark } from "../internal/chain.ts";
import { isWire } from "../internal/isWire.ts";
import { addListener } from "../internal/provider.ts";
import * as RpcError from "../errors/RpcError.ts";
import type * as Chain from "../chain/Chain.ts";
import { ask } from "../internal/ask.ts";
import { chainId } from "../rpc/namespaces/eth/client.ts";
import { cannotSay, spoke } from "./checked.ts";
import { connect, type Connector, named } from "./connector.ts";
import { isGone } from "./failures.ts";
import { checking } from "./here.ts";
import { Keeping } from "./keeping.ts";
import * as Liveness from "./liveness.ts";
import { isOfNoChain, isRead } from "./methods.ts";
import { away, isAway } from "./mismatch.ts";
import * as JsonRpc from "./jsonRpc.ts";
import { type Error, type Opened, Subscriptions, Transport } from "./service.ts";
import * as SubscriptionsOver from "./subscriptions.ts";
import { remade, remaking, type Through } from "./through.ts";
import { type Node, within } from "./timeout.ts";

/** An error that throws while it is read is the wallet's all the same: `fromWire` says so. */
const isRpcError = (error: unknown): error is typeof RpcError.Wire.Type => {
  try {
    return isWire(error);
  } catch {
    return true;
  }
};

// A provider wraps what it relays: subscription items arrive as `message` events.
const isSubscriptionMessage = Schema.is(
  Schema.Struct({
    type: Schema.Literal("eth_subscription"),
    data: Schema.Struct({ subscription: Schema.String, result: Schema.Unknown }),
  }),
);

/**
 * What became of a request, as a log at the Debug level: the method is the
 * message, and the annotations say how long it took (`ms`), what was sent
 * (`params`), and the answer as the provider gave it (`answer`), what it
 * rejected with (`error`), or that the request was given up (`interrupted`).
 */
const logged =
  (method: string, params: unknown, started: number) => (exit: Exit.Exit<unknown, unknown>) =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      Effect.logDebug(method).pipe(
        Effect.annotateLogs({
          ms: now - started,
          params,
          ...(Exit.isSuccess(exit)
            ? { answer: exit.value }
            : Option.match(Cause.findErrorOption(exit.cause), {
                onSome: (error) => ({ error }),
                onNone: () => ({ interrupted: true }),
              })),
        }),
      ),
    );

// Whether a Debug log would be written, read where the request is made: below that level the
// log, its clock and its annotations are not made at all.
const debugging = LogLevel.isEnabled("Debug");

/**
 * A transport over an EIP-1193 provider, such as an injected wallet: the wallet as it is, on
 * whichever chain its user has it on. Exported as `Eip1193.bare`, and with the reader that
 * batches as `Eip1193.layer`.
 *
 * The provider correlates calls itself and rejects with the JSON-RPC error
 * object; subscription items are the `message` events it emits, where it
 * supports `eth_subscribe`. Subscriptions fail on a provider that has no
 * events to listen to.
 *
 * Each request is logged at the Debug level once it is answered, with its
 * method, how long it took, its params, and the answer or the error as the
 * provider gave them. A wallet's requests never show in the Network tab of a
 * browser: this is where they show, with `References.MinimumLogLevel` set to
 * `"Debug"`. At the default level, nothing is logged. A provider has no URL,
 * and its requests carry no key: nothing secret is written.
 */
export const layer = (provider: Eip1193.Provider): Layer.Layer<Transport | Subscriptions> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const sent = (method: string, params: JsonRpc.Params) =>
        Effect.tryPromise({
          try: () => provider.request({ method, params }),
          catch: identity,
        });
      const request: Transport["Service"]["request"] = (method, params) =>
        Effect.flatMap(debugging, (debug) =>
          debug
            ? Effect.flatMap(Clock.currentTimeMillis, (started) =>
                Effect.onExit(sent(method, params), logged(method, params, started)),
              )
            : sent(method, params),
        ).pipe(
          Effect.mapError((error) =>
            isRpcError(error) ? RpcError.fromWire(error) : JsonRpc.malformed(error, error),
          ),
        );

      const items = yield* PubSub.unbounded<SubscriptionsOver.Item>();
      // From the first subscription on, and not before: the provider Rainbow announces hears
      // nothing more once it has lost its last listener, which a request would add and remove.
      const listening = yield* Effect.cached(
        Scope.provide(
          addListener(provider, "message", (message) => {
            if (isSubscriptionMessage(message)) PubSub.publishUnsafe(items, message.data);
          }),
          scope,
        ),
      );

      const transport = { request };
      // on whichever chain the wallet is: a memory of its reads keeps nothing by a rule
      mark(transport);
      return Context.make(Transport, transport).pipe(
        Context.add(
          Subscriptions,
          SubscriptionsOver.make({
            request,
            items,
            scope,
            // The provider owns its connection: there is one, as far as a caller can tell.
            connections: Stream.fromEffect(Effect.as(listening, 0)),
          }),
        ),
      );
    }),
  );

const wallet: Node = { name: "eip1193" };

/**
 * What a wallet pushes, each item given once it said the chain it is on: it goes on pushing after
 * its user moved it, under the same subscription. The subscription ends with that failure, and a
 * list goes to its next member. A wallet that is busy with its user says it later.
 */
const staying = (
  pusher: Subscriptions["Service"],
  here: Effect.Effect<unknown, Error>,
): Subscriptions["Service"] => {
  const said = Effect.retry(here, {
    while: (error) => isGone(error) || error.reason._tag === "Timeout",
    schedule: Schedule.spaced("1 second"),
  });
  const opened = (params: ReadonlyArray<unknown>): Stream.Stream<Opened, Error> =>
    Stream.unwrap(
      Effect.sync(() => {
        const moved = Deferred.makeUnsafe<never, Error>();
        const stays = (item: unknown) =>
          Effect.catch(Effect.as(said, item), (error) =>
            Effect.andThen(Deferred.fail(moved, error), Effect.never),
          );
        return pusher.opened(params).pipe(
          Stream.map(({ id, items }) => ({ id, items: Stream.mapEffect(items, stays) })),
          Stream.interruptWhen(Deferred.await(moved)),
        );
      }),
    );
  return Liveness.mark(
    remaking(
      { opened, subscribe: (params) => Stream.switchMap(opened(params), ({ items }) => items) },
      (through) => staying(remade(pusher, through), here),
    ),
    Liveness.of(pusher),
  );
};

/**
 * The transport of a wallet for `chain`: the wallet is asked its chain with each request, since
 * its user moves it with no word.
 *
 * ```text
 * a read           leaves beside the question. Its answer, or its revert, is given once the wallet
 *                  said `chain`
 *   to be kept     the question is asked again after the answer: the wallet can be moved between the
 *                  two. One that does not say its chain is believed, and what it answers is not kept
 * wallet_ methods, the accounts    sent as they are
 * anything else    leaves after the question
 * what it pushes   each item is given after the question
 * ```
 *
 * Its chain is the one it was given for, wherever the wallet is: `Transport.chainId` asks nothing,
 * and a signer that finds the wallet elsewhere is the one to move it.
 */
const following = (chain: Chain.Any, provider: Eip1193.Provider) =>
  Layer.effectContext(
    Effect.map(Layer.build(layer(provider)), (context) => {
      const inner = Context.get(context, Transport);
      /**
       * Fails while the wallet is on another chain. Whether it said which chain it is on. Not shared:
       * the answer of a question asked before says nothing of a request that leaves now.
       */
      const here: Effect.Effect<boolean, Error> = within(
        wallet,
        "eth_chainId",
        Effect.provideService(ask(chainId()), Transport, inner),
      ).pipe(
        Effect.matchEffect({
          onSuccess: (id) =>
            id === chain.id ? Effect.succeed(true) : Effect.fail(away(chain, wallet.name, id)),
          onFailure: (error) => (cannotSay(error) ? Effect.succeed(false) : Effect.fail(error)),
        }),
      );
      const read = (answer: Effect.Effect<unknown, Error>) =>
        Effect.withFiber<unknown, Error>((fiber) => {
          const kept = fiber.getRef(Keeping);
          return Effect.flatMap(
            Effect.all([here, Effect.result(answer)], { concurrency: "unbounded" }),
            ([said, got]) => {
              // nobody answered: there is nothing to keep
              if (kept === undefined || (Result.isFailure(got) && !spoke(got.failure))) {
                return Effect.fromResult(got);
              }
              const still = Effect.catch(here, (error) =>
                isAway(error) ? Effect.fail(error) : Effect.succeed(false),
              );
              return Effect.flatMap(said ? still : Effect.succeed(false), (sure) => {
                if (!sure) kept.doubted = true;
                return Effect.fromResult(got);
              });
            },
          );
        });
      const through: Through = (send) => (method, params) => {
        const sent = send(method, params);
        if (isOfNoChain(method)) return sent;
        return isRead(method) ? read(sent) : Effect.andThen(here, sent);
      };
      // the check that a member of a list waits for: its transport says that it waits for none
      return Context.make(
        Transport,
        checking(Transport.of({ request: through(inner.request) }), Effect.void),
      ).pipe(
        Context.add(
          Subscriptions,
          checking(
            staying(remade(Context.get(context, Subscriptions), through), here),
            Effect.asVoid(here),
          ),
        ),
      );
    }),
  );

/**
 * Transport: an EIP-1193 provider, for the chain it is piped into:
 * `mainnet.pipe(Transport.eip1193(provider))`. Reads go through the wallet, to its node.
 *
 * A wallet changes chain when its user says so: it is asked `eth_chainId` with every request, and
 * while it is on another chain a read fails with a `TransportError`, reason `WrongChain`. Its
 * `wallet_` methods and its accounts are asked whatever its chain, so that it can be moved back. To
 * read through a wallet on whichever chain it is, provide `Eip1193.layer(provider)`.
 */
export const eip1193 =
  (provider: Eip1193.Provider): Connector<never, Transport | Subscriptions> =>
  (chain) =>
    connect(chain, named(following(chain, provider), wallet));
