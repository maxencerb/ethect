import {
  type Cause,
  Context,
  Deferred,
  Effect,
  Layer,
  Queue,
  Result,
  Schedule,
  Schema,
  Scope,
  Stream,
} from "effect";
import type * as Eip1193 from "./Eip1193.ts";
import { mark } from "../internal/chain.ts";
import { addListener } from "../internal/provider.ts";
import type * as Chain from "../chain/Chain.ts";
import { ask } from "../internal/ask.ts";
import { chainId } from "../rpc/namespaces/eth/client.ts";
import { cannotSay, spoke } from "./checked.ts";
import { connect, type Connector, named } from "./connector.ts";
import { isGone } from "./failures.ts";
import { checking } from "./here.ts";
import { Keeping } from "./keeping.ts";
import * as Liveness from "./liveness.ts";
import { isHeld, isOfNoChain, isRead } from "./methods.ts";
import { away, isAway } from "./mismatch.ts";
import { requests } from "./requests.ts";
import { type Error, type Opened, Subscriptions, Transport } from "./service.ts";
import * as SubscriptionsOver from "./subscriptions.ts";
import { remade, remaking, type Through } from "./through.ts";
import { limited, type Node } from "./timeout.ts";

// A provider wraps what it relays: subscription items arrive as `message` events.
const isSubscriptionMessage = Schema.is(
  Schema.Struct({
    type: Schema.Literal("eth_subscription"),
    data: Schema.Struct({ subscription: Schema.String, result: Schema.Unknown }),
  }),
);

/**
 * A read has the time that `Transport.Timeout` says, as over any node. Anything else may be a
 * prompt that a person reads, and has as long as they take.
 */
const inTime: Through = (request) => {
  const timed = limited({ name: "The wallet" })(request);
  return (method, params) => (isRead(method) || isHeld(method) ? timed : request)(method, params);
};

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
 * A read the provider does not answer within `Transport.Timeout`, 30 seconds by default, fails with
 * the reason `Timeout`. What may ask a person has no limit: `Effect.timeout` around it gives one.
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
      const transport = Transport.of({ request: inTime(requests(provider).request) });
      // on whichever chain the wallet is, as what it is made of
      mark(transport);

      // One queue for each subscription. A page that only sends would ship a PubSub for this alone.
      const queues = new Set<Queue.Queue<SubscriptionsOver.Item, Cause.Done>>();
      const listen = Effect.acquireRelease(
        Effect.tap(Queue.unbounded<SubscriptionsOver.Item, Cause.Done>(), (queue) =>
          Effect.sync(() => queues.add(queue)),
        ),
        (queue) =>
          Effect.suspend(() => {
            queues.delete(queue);
            // what nobody read goes with the subscription
            return Effect.andThen(Queue.clear(queue), Queue.end(queue));
          }),
      ).pipe(Effect.map(Stream.fromQueue));
      // From the first subscription on, and not before: the provider Rainbow announces hears
      // nothing more once it has lost its last listener, which a request would add and remove.
      const listening = yield* Effect.cached(
        Scope.provide(
          addListener(provider, "message", (message) => {
            if (!isSubscriptionMessage(message)) return;
            for (const queue of queues) Queue.offerUnsafe(queue, message.data);
          }),
          scope,
        ),
      );

      return Context.make(Transport, transport).pipe(
        Context.add(
          Subscriptions,
          SubscriptionsOver.over({
            request: transport.request,
            listen,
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
const following = (chain: Chain.Chain, provider: Eip1193.Provider) =>
  Layer.effectContext(
    Effect.map(Layer.build(layer(provider)), (context) => {
      const inner = Context.get(context, Transport);
      /**
       * Fails while the wallet is on another chain. Whether it said which chain it is on. Not shared:
       * the answer of a question asked before says nothing of a request that leaves now.
       */
      const here: Effect.Effect<boolean, Error> = Effect.provideService(
        ask(chainId()),
        Transport,
        inner,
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
