import { Context, Effect, Layer, PubSub, Schema, Scope, Stream } from "effect";
import { requests } from "./requests.ts";
import type * as Eip1193 from "./Eip1193.ts";
import { addListener } from "../internal/provider.ts";
import { type Connector, fromLayer, named } from "./connector.ts";
import { Subscriptions, Transport } from "./service.ts";
import * as SubscriptionsOver from "./subscriptions.ts";

// A provider wraps what it relays: subscription items arrive as `message` events.
const isSubscriptionMessage = Schema.is(
  Schema.Struct({
    type: Schema.Literal("eth_subscription"),
    data: Schema.Struct({ subscription: Schema.String, result: Schema.Unknown }),
  }),
);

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
      const transport = requests(provider);
      const { request } = transport;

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

/**
 * Transport: an EIP-1193 provider, for the chain it is piped into:
 * `mainnet.pipe(Transport.eip1193(provider))`. Reads go through the wallet, to its node.
 *
 * A wallet changes chain when its user says so. As the transport of a chain it is checked
 * once, when it is first used: to talk to a wallet whatever its chain, as `Wallet` methods
 * do, provide `Eip1193.layer(provider)`, or `Eip1193.bare(provider)` for the transport alone.
 */
export const eip1193 = (provider: Eip1193.Provider): Connector<never, Transport | Subscriptions> =>
  fromLayer(named(layer(provider), { name: "eip1193" }));
