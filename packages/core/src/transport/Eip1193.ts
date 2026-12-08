/**
 * EIP-1193 providers: the object a wallet injects (`window.ethereum`) or a
 * wallet SDK hands out. `layer` is one as a transport, on whichever chain the
 * wallet is on, and `Transport.eip1193` gives it to a chain. The streams here
 * are the events it emits.
 */
import { Effect, Queue, Schema, Stream } from "effect";
import * as Address from "../primitives/Address.ts";
import { CodecError } from "../errors/CodecError.ts";
import type { Codec } from "../internal/codec.ts";
import { addListener } from "../internal/provider.ts";
import * as Quantity from "../primitives/Quantity.ts";
import * as RpcError from "../errors/RpcError.ts";
import type { TransportError } from "../errors/TransportError.ts";

export { layer } from "./provider.ts";

/** An EIP-1193 provider. */
export interface Provider {
  request(args: { readonly method: string; readonly params?: unknown }): Promise<unknown>;
  on(event: string, listener: (payload: any) => void): unknown;
  removeListener(event: string, listener: (payload: any) => void): unknown;
}

/**
 * What an event stream can fail with: the provider cannot be listened to, or
 * it emitted a payload of the wrong shape.
 */
export type Error = TransportError | CodecError;

/**
 * The raw payloads of one of the provider's events, for as long as the stream
 * runs. Fails when the provider cannot be listened to.
 */
export const listen = (provider: Provider, event: string): Stream.Stream<unknown, TransportError> =>
  Stream.callback<unknown, TransportError>((queue) =>
    addListener(provider, event, (payload) => void Queue.offerUnsafe(queue, payload)),
  );

const decoded = <S extends Codec>(provider: Provider, event: string, schema: S) => {
  const decode = Schema.decodeUnknownEffect(schema);
  return listen(provider, event).pipe(
    Stream.mapEffect((payload) =>
      Effect.mapError(
        decode(payload),
        (cause) => new CodecError({ method: event, on: "result", value: payload, cause }),
      ),
    ),
  );
};

/** The accounts the wallet exposes, each time they change. Empty when it locks or disconnects. */
export const accountsChanged = (
  provider: Provider,
): Stream.Stream<ReadonlyArray<Address.Address>, Error> =>
  decoded(provider, "accountsChanged", Schema.Array(Address.wireSchema));

/** The id of the chain the wallet is on, each time it changes. */
export const chainChanged = (provider: Provider): Stream.Stream<number, Error> =>
  decoded(provider, "chainChanged", Quantity.numberSchema);

/** The chain id, each time the provider becomes able to reach a chain. */
export const connect = (provider: Provider): Stream.Stream<number, Error> =>
  decoded(provider, "connect", Schema.Struct({ chainId: Quantity.numberSchema })).pipe(
    Stream.map(({ chainId }) => chainId),
  );

/** The reason, each time the provider loses every chain. */
export const disconnect = (provider: Provider): Stream.Stream<RpcError.RpcError, Error> =>
  decoded(provider, "disconnect", RpcError.Wire).pipe(Stream.map(RpcError.fromWire));
