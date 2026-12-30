import { Context, Deferred, Effect, Layer, Result, Schedule, Schema, Scope, Stream } from "effect";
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
import { type Kept, Keeping } from "./keeping.ts";
import * as Liveness from "./liveness.ts";
import { isHeld, isOfNoChain, isRead } from "./methods.ts";
import { away, isAway } from "./mismatch.ts";
import { requests } from "./requests.ts";
import { type Error, type Opened, Subscriptions, Transport } from "./service.ts";
import { type Stay, Staying } from "./staying.ts";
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

const wallet: Node = { name: "eip1193" };

/**
 * Fails while the wallet is on another chain. Whether it said which chain it is on. Not shared: the
 * answer of a question asked before says nothing of a request that leaves now.
 */
const here = (
  request: Transport["Service"]["request"],
  chain: Stay,
): Effect.Effect<boolean, Error> =>
  ask(chainId()).pipe(
    Effect.provideService(Transport, Transport.of({ request })),
    Effect.matchEffect({
      onSuccess: (id) =>
        id === chain.id ? Effect.succeed(true) : Effect.fail(away(chain, wallet.name, id)),
      onFailure: (error) => (cannotSay(error) ? Effect.succeed(false) : Effect.fail(error)),
    }),
  );

/** A read, given once the wallet said the chain. */
const read = (
  here: Effect.Effect<boolean, Error>,
  answer: Effect.Effect<unknown, Error>,
  kept: Kept | undefined,
): Effect.Effect<unknown, Error> =>
  Effect.flatMap(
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

/**
 * The requests of a wallet. While what is asked is about a chain ({@link Staying}), the wallet is asked
 * its own with each of them, since its user moves it with no word.
 *
 * ```text
 * a read           leaves beside the question. Its answer, or its revert, is given once the wallet
 *                  said the chain
 *   to be kept     the question is asked again after the answer: the wallet can be moved between the
 *                  two. One that does not say its chain is believed, and what it answers is not kept
 * wallet_ methods, the accounts    sent as they are
 * anything else    leaves after the question
 * what it pushes   each item is given after the question                               `pushing`
 * ```
 */
const asking: Through = (send) => (method, params) =>
  Effect.withFiber((fiber) => {
    const chain = fiber.getRef(Staying);
    const sent = send(method, params);
    if (chain === undefined || isOfNoChain(method)) return sent;
    const said = here(send, chain);
    return isRead(method) ? read(said, sent, fiber.getRef(Keeping)) : Effect.andThen(said, sent);
  });

/**
 * What a wallet pushes. While somebody asks about a chain, each item is given once it said that one: it
 * goes on pushing after its user moved it, under the same subscription. The subscription ends with that
 * failure, and a list goes to its next member. A wallet that is busy with its user says it later.
 */
const pushing = (
  request: Transport["Service"]["request"],
  pusher: Subscriptions["Service"],
): Subscriptions["Service"] => {
  const opened = (params: ReadonlyArray<unknown>): Stream.Stream<Opened, Error> =>
    Stream.unwrap(
      Effect.map(Staying, (chain) => {
        const all = pusher.opened(params);
        if (chain === undefined) return all;
        const said = Effect.retry(here(request, chain), {
          while: (error) => isGone(error) || error.reason._tag === "Timeout",
          schedule: Schedule.spaced("1 second"),
        });
        const moved = Deferred.makeUnsafe<never, Error>();
        const stays = (item: unknown) =>
          Effect.catch(Effect.as(said, item), (error) =>
            Effect.andThen(Deferred.fail(moved, error), Effect.never),
          );
        return all.pipe(
          Stream.map(({ id, items }) => ({ id, items: Stream.mapEffect(items, stays) })),
          Stream.interruptWhen(Deferred.await(moved)),
        );
      }),
    );
  return Liveness.mark(
    remaking({ opened }, (through) => pushing(request, remade(pusher, through))),
    Liveness.of(pusher),
  );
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
 * method, how long it took and how it ended. A wallet's requests never show in
 * the Network tab of a browser: this is where they show, with
 * `References.MinimumLogLevel` set to `"Debug"`. At the default level, nothing
 * is logged. The params and the answer are not in the log: they may hold the
 * URL of a node, a message or a signature.
 */
export const layer = (provider: Eip1193.Provider): Layer.Layer<Transport | Subscriptions> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const request = asking(inTime(requests(provider).request));
      const transport = Transport.of({ request });
      // on whichever chain the wallet is, as what it is made of
      mark(transport);

      const { push, listen } = SubscriptionsOver.listeners();
      // From the first subscription on, and not before: the provider Rainbow announces hears
      // nothing more once it has lost its last listener, which a request would add and remove.
      const listening = yield* Effect.cached(
        Scope.provide(
          addListener(provider, "message", (message) => {
            if (!isSubscriptionMessage(message)) return;
            push(message.data);
          }),
          scope,
        ),
      );
      const subscriptions = SubscriptionsOver.over({
        request,
        listen,
        scope,
        // The provider owns its connection: there is one, as far as a caller can tell.
        connections: Stream.fromEffect(Effect.as(listening, 0)),
      });

      return Context.make(Transport, transport).pipe(
        Context.add(Subscriptions, pushing(request, subscriptions)),
      );
    }),
  );

/**
 * The transport of a wallet for `chain`: all that it is asked is about that one.
 *
 * Its chain is the one it was given for, wherever the wallet is: `Transport.chainId` asks nothing,
 * and a signer that finds the wallet elsewhere is the one to move it.
 */
const following = (chain: Chain.Chain, provider: Eip1193.Provider) => {
  const pushes = (pusher: Subscriptions["Service"]): Subscriptions["Service"] =>
    Liveness.mark(
      remaking(
        {
          opened: (params) => Stream.provideService(pusher.opened(params), Staying, chain),
        },
        (through) => pushes(remade(pusher, through)),
      ),
      Liveness.of(pusher),
    );
  return Layer.effectContext(
    Effect.map(Layer.build(layer(provider)), (context) => {
      const { request } = Context.get(context, Transport);
      const transport = Transport.of({
        request: (method, params) => Effect.provideService(request(method, params), Staying, chain),
      });
      // the check that a member of a list waits for: its transport says that it waits for none
      return Context.make(Transport, checking(transport, Effect.void)).pipe(
        Context.add(
          Subscriptions,
          checking(
            pushes(Context.get(context, Subscriptions)),
            Effect.asVoid(here(request, chain)),
          ),
        ),
      );
    }),
  );
};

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
