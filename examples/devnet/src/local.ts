import { NodeServices } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { Block, type Chain, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";
import { AnvilNode, TestSigner } from "@ethect/core/testing";

export interface Options {
  /** How the app reaches a node: the `node` of its `src/node.ts`. Plain HTTP when left out. */
  readonly node?: (
    chain: Chain.Chain,
    url: string,
  ) => Transport.Connected<HttpClient.HttpClient, Transport.Transport>;
  /** The URL of a node of mainnet to fork. */
  readonly fork?: string | undefined;
}

/** The block to fork at: one for a process, so that anvil keeps what it read for the next fork. */
let block: bigint | undefined;
const forkBlock = (url: string) =>
  Effect.gen(function* () {
    block ??= yield* Eth.blockNumber();
    return block;
  }).pipe(Effect.provide(Transport.bare(mainnet.pipe(Transport.http(url)))));

/** Starts an anvil with the id of a chain, empty or a fork of mainnet, until the scope closes. */
export const start = (chain: Chain.Any, fork?: string) =>
  Effect.gen(function* () {
    const args = ["--chain-id", `${chain.id}`];
    if (fork) args.push("--fork-url", fork, "--fork-block-number", `${yield* forkBlock(fork)}`);
    return yield* AnvilNode.make({ args, startTimeout: "30 seconds" });
  });

/** Signs for the accounts of anvil. The nodes are next door: a new block is seen at once. */
const besides = Layer.merge(
  TestSigner.layer({ unattended: true }),
  Layer.succeed(Block.Interval, "20 millis"),
);
const platform = Layer.merge(NodeServices.layer, FetchHttpClient.layer);
const plain: Options["node"] = (chain, url) => chain.pipe(Transport.http(url));

/** A fresh node for one chain, which is the `Transport`, and what signs for its accounts. */
export const chain = (chain: Chain.Chain, { node = plain, fork }: Options = {}) =>
  Layer.unwrap(
    Effect.map(AnvilNode.AnvilNode, ({ httpUrl }) => Transport.layer(node(chain, httpUrl))),
  ).pipe(
    Layer.provideMerge(Layer.effect(AnvilNode.AnvilNode, start(chain, fork))),
    Layer.provideMerge(besides),
    Layer.provide(platform),
  );

/** A fresh node for each of several chains, which `Transport.on` picks from. */
export const chains = (chains: ReadonlyArray<Chain.Chain>, { node = plain, fork }: Options = {}) =>
  Effect.forEach(
    chains,
    (chain) => Effect.map(start(chain, fork), ({ httpUrl }) => node(chain, httpUrl)),
    { concurrency: "unbounded" },
  ).pipe(
    Effect.map(Transport.chains),
    Layer.unwrap,
    Layer.provideMerge(besides),
    Layer.provide(platform),
  );
