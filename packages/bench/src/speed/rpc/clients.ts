/** The clients of each library over the node of `node.ts`: over a provider, and over HTTP. */
import { Signer, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Effect, Layer, ManagedRuntime, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import * as Ethers from "ethers";
import { createPublicClient, createWalletClient, custom, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet as viemMainnet } from "viem/chains";
import * as Node from "./node.ts";

/** The first key of anvil: public, worthless. */
const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const URL = "http://node.invalid/rpc";
const fetch = Node.fetch as unknown as typeof globalThis.fetch;

export const layers = {
  provider: Transport.layer(mainnet.pipe(Transport.eip1193(Node.provider))),
  http: Transport.layer(mainnet.pipe(Transport.http(URL))).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
  ),
};
export const signer = Signer.privateKey(Redacted.make(KEY));

/** A runtime built once: what an app keeps, and runs every call in. */
export const runtimeOf = async <R, E>(layer: Layer.Layer<R, E>) => {
  const runtime = ManagedRuntime.make(layer);
  await runtime.runPromise(Effect.void);
  return runtime;
};

export const viem = {
  provider: createPublicClient({ chain: viemMainnet, transport: custom(Node.provider) }),
  http: createPublicClient({ chain: viemMainnet, transport: http(URL, { fetchFn: fetch }) }),
};
export const viemWallet = () =>
  createWalletClient({
    account: privateKeyToAccount(KEY),
    chain: viemMainnet,
    transport: http(URL, { fetchFn: fetch }),
  });

// ethers keeps an answer for 250 ms and gives it again: told not to, or it is timed on nothing.
const options = { staticNetwork: true, cacheTimeout: -1, batchMaxCount: 1 };
const request = new Ethers.FetchRequest(URL);
request.getUrlFunc = async ({ url, body }) => {
  const response = await Node.fetch(url, { body: Ethers.toUtf8String(body!) });
  return {
    statusCode: 200,
    statusMessage: "OK",
    headers: { "content-type": "application/json" },
    body: new Uint8Array(await response.arrayBuffer()),
  };
};
const overHttp = new Ethers.JsonRpcProvider(request, 1, options);
export const ethers = {
  provider: new Ethers.BrowserProvider(Node.provider, 1, options),
  http: overHttp,
  wallet: new Ethers.Wallet(KEY, overHttp),
};
