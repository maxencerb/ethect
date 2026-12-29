/**
 * EIP-1193 providers: the object a wallet injects (`window.ethereum`) or a
 * wallet SDK hands out. `layer` is one as a transport, on whichever chain the
 * wallet is on, with the reader that batches; `bare` is the transport alone, and
 * `Transport.eip1193` gives it to a chain. The streams here
 * are the events it emits. `make` is one of your own.
 */
import { Effect, Layer, Queue, Schema, type Scope, Stream } from "effect";
import { byChain } from "../call/batching/byChain.ts";
import { make as batching } from "../call/batching/reader.ts";
import { complete } from "../call/complete.ts";
import { Reader } from "../call/Reader.ts";
import * as Address from "../primitives/Address.ts";
import { CodecError } from "../errors/CodecError.ts";
import type { Codec } from "../internal/codec.ts";
import { addListener } from "../internal/provider.ts";
import * as Quantity from "../primitives/Quantity.ts";
import * as RpcError from "../errors/RpcError.ts";
import type { TransportError } from "../errors/TransportError.ts";

import * as Made from "./made.ts";
export { Deadline } from "./deadline.ts";
import { layer as transport } from "./provider.ts";
import type { Subscriptions, Transport } from "./service.ts";

/** An EIP-1193 provider. */
export interface Provider {
  request(args: { readonly method: string; readonly params?: unknown }): Promise<unknown>;
  on(event: string, listener: (payload: any) => void): unknown;
  removeListener(event: string, listener: (payload: any) => void): unknown;
  /**
   * Its wallet is told the chain of each request, the one the provider was on when it was asked, and
   * answers it there whatever chain the provider goes to since. WalletConnect and Coinbase Wallet do.
   * An extension that signs on the chain it is on does not: while it shows a payment, a switch to
   * another chain is refused with `SignerError` `RequestPending`.
   */
  readonly namesChain?: true;
}

/**
 * A provider of your own, which answers each request with an effect: for `Wallets.of`,
 * `Signer.wallet` and `Transport.eip1193`, as the one of any wallet.
 *
 * - The effect succeeds with the answer as JSON-RPC writes it: a chain id is `"0x1"`. Nothing is
 *   `null`. `params` is what the app sent, not checked, and `[]` when it sent none.
 * - It fails with the error of a wallet, `{ code, message, data? }`, and the app gets an `Error`
 *   that has them. An `RpcError` is one.
 * - A `TransportError` is code -32603 with its message. A defect is code -32603 too, and says its
 *   kind alone, since its message may hold a secret.
 * - What it needs comes from where `make` runs. When the program that asks gives up comes from that
 *   program: `yield* Eip1193.Deadline` in the effect.
 * - `emit` tells the app what happened, such as `accountsChanged` with the accounts. A listener
 *   that throws keeps nothing from the others.
 * - Once the scope closes, the requests that wait are interrupted, and refused with 4900. So are all
 *   that come after: no effect runs for them, and their `data` says so, `{ sent: false }`.
 */
export const make: <R = never>(
  answer: (
    method: string,
    params: unknown,
  ) => Effect.Effect<unknown, typeof RpcError.Wire.Type | TransportError, R>,
) => Effect.Effect<
  {
    readonly provider: Provider;
    readonly emit: (event: string, payload: unknown) => void;
  },
  never,
  R | Scope.Scope
> = Made.make;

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
  decoded(provider, "disconnect", RpcError.Wire).pipe(
    Stream.map((error) => RpcError.fromWire(error)),
  );

/**
 * The wallet as the `Transport` of a program, on whichever chain its user has it on, with
 * `Subscriptions` where the provider emits them, and no reader. Its requests are the
 * provider's `request`. For a program that reads no contract, or one that picks its reader:
 * `Layer.merge(Eip1193.bare(provider), Call.direct)`.
 *
 * Each request is logged at the Debug level once it is answered, with its method, how long it
 * took, its params, and the answer or the error as the provider gave them. A provider has no
 * URL, and its requests carry no key: nothing secret is written.
 */
export const bare: (provider: Provider) => Layer.Layer<Transport | Subscriptions> = transport;

/**
 * How calls are read: asked of the reader, which merges them into multicalls by default. What
 * it learns of a chain, whether it is ArbOS and how its base fee is read, is kept by chain id.
 */
const reads = Layer.succeed(Reader)(complete(batching({}, byChain)));

/**
 * The wallet, as `Eip1193.bare` gives it, and the reader that batches: a call run as an
 * effect, `Erc20(USDC).balanceOf(owner)`, asks the reader this layer gives, and its reads go
 * through the wallet to its node, merged into `eth_call`s to Multicall3. What a dapp that reads
 * through the wallet wants.
 *
 * Its user can move the wallet to another chain, and not every wallet says so: given for no
 * chain, `Transport.chainId` asks it each time, it keeps no answer by a read rule, and a read
 * rule only shares a read on its way. An answer at a block hash is kept. A group of reads that
 * holds `Call.blockNumber`, `Call.blockHash` or `Call.baseFee` beside other reads, or one of
 * them alone under an override, asks `eth_chainId` first, and what the reader learnt of that
 * chain is used. What it learns is kept for that chain once the wallet is sure to be on it.
 * To keep answers, give it its chain:
 * `Transport.layer(mainnet.pipe(Transport.eip1193(provider)))`.
 */
export const layer = (provider: Provider): Layer.Layer<Transport | Subscriptions | Reader> =>
  Layer.merge(transport(provider), reads);
