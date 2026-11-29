/**
 * The two services every method is written against. A transport implements
 * `Transport`, and `Subscriptions` too when its connection can push.
 */
import { Context, type Effect, type Stream } from "effect";
import type { RpcError } from "../errors/RpcError.ts";
import type { TransportError } from "../errors/TransportError.ts";
import type { Params } from "./jsonRpc.ts";

/** What a transport can fail with. */
export type Error = RpcError | TransportError;

/** Sends JSON-RPC calls to a node or wallet. */
export class Transport extends Context.Service<
  Transport,
  {
    /** Sends one call and returns its `result` as the node sent it. */
    readonly request: (method: string, params: Params) => Effect.Effect<unknown, Error>;
  }
>()("@ethect/core/Transport") {}

/** Opens `eth_subscribe` subscriptions. Provided by transports that can push. */
export class Subscriptions extends Context.Service<
  Subscriptions,
  {
    /**
     * Subscribes with the given `eth_subscribe` params and streams the items
     * the node pushes. The subscription is cancelled when the stream ends.
     */
    readonly subscribe: (params: ReadonlyArray<unknown>) => Stream.Stream<unknown, Error>;
  }
>()("@ethect/core/Subscriptions") {}
