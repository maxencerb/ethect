import { Context, Effect, Layer, PubSub, Schema, Stream } from "effect";
import type * as Eip1193 from "./Eip1193.ts";
import { addListener } from "../internal/provider.ts";
import * as RpcError from "../errors/RpcError.ts";
import * as JsonRpc from "./jsonRpc.ts";
import { Subscriptions, Transport } from "./service.ts";
import * as SubscriptionsOver from "./subscriptions.ts";

const isRpcError = Schema.is(RpcError.Wire);

// A provider wraps what it relays: subscription items arrive as `message` events.
const isSubscriptionMessage = Schema.is(
  Schema.Struct({
    type: Schema.Literal("eth_subscription"),
    data: Schema.Struct({ subscription: Schema.String, result: Schema.Unknown }),
  }),
);

/**
 * A transport over an EIP-1193 provider, such as an injected wallet.
 *
 * The provider correlates calls itself and rejects with the JSON-RPC error
 * object; subscription items are the `message` events it emits, where it
 * supports `eth_subscribe`. Subscriptions fail on a provider that has no
 * events to listen to.
 */
export const eip1193 = (provider: Eip1193.Provider): Layer.Layer<Transport | Subscriptions> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const request: Transport["Service"]["request"] = (method, params) =>
        Effect.tryPromise({
          try: () => provider.request({ method, params }),
          catch: (error) =>
            isRpcError(error) ? RpcError.fromWire(error) : JsonRpc.malformed(error, error),
        });

      const items = yield* PubSub.unbounded<SubscriptionsOver.Item>();
      const listening = yield* Effect.exit(
        addListener(provider, "message", (message) => {
          if (isSubscriptionMessage(message)) PubSub.publishUnsafe(items, message.data);
        }),
      );

      return Context.make(Transport, { request }).pipe(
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
