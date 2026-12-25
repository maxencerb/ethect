import {
  Cause,
  Clock,
  Context,
  Effect,
  Exit,
  identity,
  Layer,
  LogLevel,
  Option,
  PubSub,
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
import { refusalOf } from "./checked.ts";
import { connect, type Connector, named } from "./connector.ts";
import { checking } from "./here.ts";
import { isRead } from "./methods.ts";
import * as JsonRpc from "./jsonRpc.ts";
import { Subscriptions, Transport } from "./service.ts";
import * as SubscriptionsOver from "./subscriptions.ts";
import { remade, type Through } from "./through.ts";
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
 * The transport of a wallet for `chain`: the wallet is asked its chain with each request, since
 * its user moves it with no word. A read leaves beside the question, and its answer is given when
 * the wallet was on `chain`. Anything else leaves after it.
 */
const following = (chain: Chain.Any, provider: Eip1193.Provider) =>
  Layer.effectContext(
    Effect.map(Layer.build(layer(provider)), (context) => {
      const inner = Context.get(context, Transport);
      const refusal = refusalOf(chain, wallet);
      // not shared: the answer of a question asked before says nothing of a request that leaves now
      const here = within(
        wallet,
        "eth_chainId",
        Effect.provideService(ask(chainId()), Transport, inner).pipe(
          Effect.result,
          Effect.flatMap((said) => {
            const error = refusal(said);
            return error === undefined ? Effect.void : Effect.fail(error);
          }),
        ),
      );
      const through: Through = (send) => (method, params) =>
        method === "eth_chainId"
          ? send(method, params)
          : isRead(method)
            ? Effect.map(
                Effect.all([here, send(method, params)], { concurrency: "unbounded" }),
                ([, answer]) => answer,
              )
            : Effect.andThen(here, send(method, params));
      const subscriptions = remade(Context.get(context, Subscriptions), through);
      return Context.make(
        Transport,
        checking(Transport.of({ request: through(inner.request) }), here),
      ).pipe(Context.add(Subscriptions, checking(subscriptions, here)));
    }),
  );

/**
 * Transport: an EIP-1193 provider, for the chain it is piped into:
 * `mainnet.pipe(Transport.eip1193(provider))`. Reads go through the wallet, to its node.
 *
 * A wallet changes chain when its user says so: it is asked `eth_chainId` with every request, and
 * while it is on another chain each fails with a `TransportError`, reason `WrongChain`. To talk to
 * a wallet whatever its chain, as `Wallet` methods do, provide `Eip1193.layer(provider)`, or
 * `Eip1193.bare(provider)` for the transport alone.
 */
export const eip1193 =
  (provider: Eip1193.Provider): Connector<never, Transport | Subscriptions> =>
  (chain) =>
    connect(chain, named(following(chain, provider), wallet));
