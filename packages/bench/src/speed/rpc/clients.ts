/**
 * The clients of the per-call benches, each over the in-memory node of
 * `node.ts`: ethect runtimes (a layer built once in a `ManagedRuntime`, then
 * `runPromise` per call) and viem clients, over the same provider or `fetch`.
 */
import { Effect, Layer, ManagedRuntime, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Signer, Transport } from "@ethect/core";
import { mainnet as ethectMainnet } from "@ethect/core/chains";
import { createPublicClient, createWalletClient, custom, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet as viemMainnet } from "viem/chains";
import * as Node from "./node.ts";

/** Anvil's first key: a well-known test key, never a secret. */
export const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const URL = "http://node.invalid/rpc";

// ---------------------------------------------------------------------------
// ethect

/** The service with nothing in it: answers at once, synchronously. The floor of a transport. */
export const rawLayer = Layer.succeed(Transport.Transport, {
  request: (method, params) =>
    Effect.sync(() => Node.answer(method, params as ReadonlyArray<unknown>)),
});

/** A transport of your own over the provider: one `Effect.promise` per call. */
export const promiseLayer = Layer.succeed(Transport.Transport, {
  request: (method, params) => Effect.promise(() => Node.provider.request({ method, params })),
});

const fetchLayer = FetchHttpClient.layer.pipe(
  Layer.provideMerge(Layer.succeed(FetchHttpClient.Fetch, Node.fetch as typeof globalThis.fetch)),
);

/** What a chain's transport can be wrapped with, as a program would write it. */
const passthrough = Transport.wrap({ request: (request, next) => next(request) });

export const ethectLayers = {
  /** The bare service, no chain: the floor. */
  raw: rawLayer,
  /** `Transport.layer` over a layer of your own that awaits a promise. */
  promise: Transport.layer(ethectMainnet.pipe(Transport.fromLayer(promiseLayer))),
  /** `Transport.eip1193(provider)`: what viem's `custom(provider)` is to viem. */
  eip1193: Transport.layer(ethectMainnet.pipe(Transport.eip1193(Node.provider))),
  eip1193Wrapped: Transport.layer(
    ethectMainnet.pipe(Transport.eip1193(Node.provider), passthrough),
  ),
  eip1193Measured: Transport.layer(
    ethectMainnet.pipe(Transport.eip1193(Node.provider), Transport.measured),
  ),
  eip1193Fallback: Transport.layer(
    ethectMainnet.pipe(Transport.fallback([Transport.eip1193(Node.provider)])),
  ),
  http: Transport.layer(ethectMainnet.pipe(Transport.http(URL))).pipe(
    Layer.provideMerge(fetchLayer),
  ),
  httpBatch: Transport.layer(ethectMainnet.pipe(Transport.http(URL, { batch: {} }))).pipe(
    Layer.provideMerge(fetchLayer),
  ),
};

/** The signer of the send benches: the key as a `Redacted`, as the library wants it. */
export const signerLayer = Signer.privateKey(Redacted.make(KEY));

/** A runtime built once: what an app keeps and runs every call in. */
export const runtimeOf = async <R, E>(layer: Layer.Layer<R, E>) => {
  const runtime = ManagedRuntime.make(layer);
  await runtime.runPromise(Effect.void);
  return runtime;
};

// ---------------------------------------------------------------------------
// viem

const fetchFn = Node.fetch as unknown as typeof globalThis.fetch;

export const viemTransports = {
  custom: custom(Node.provider),
  http: http(URL, { fetchFn }),
  httpBatch: http(URL, { fetchFn, batch: true }),
};

/** A public client; `multicall` turns on its batching of `eth_call`s, as viem's `batch.multicall` takes it. */
export const viemClient = (
  transport: keyof typeof viemTransports,
  multicall?: true | { readonly batchSize?: number; readonly wait?: number },
) =>
  createPublicClient({
    chain: viemMainnet,
    transport: viemTransports[transport],
    ...(multicall !== undefined && { batch: { multicall } }),
  });

export const viemWallet = (transport: keyof typeof viemTransports) =>
  createWalletClient({
    account: privateKeyToAccount(KEY),
    chain: viemMainnet,
    transport: viemTransports[transport],
  });
