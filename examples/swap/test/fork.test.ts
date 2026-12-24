import { NodeServices } from "@effect/platform-node";
import { assert, layer } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Block, Call, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";
import { AnvilNode, TestWallet } from "@ethect/core/testing";
import { uniswap } from "../src/config.ts";
import { Local, order, swapWith } from "./local.ts";

const url = process.env["MAINNET_RPC_URL"];

// The usual accounts of a test node have code on mainnet: these are others.
const args = url ? ["--fork-url", url, "--mnemonic-seed-unsafe", "7001"] : [];
const Node = AnvilNode.layer({ args, startTimeout: "30 seconds" }).pipe(
  Layer.provide(NodeServices.layer),
);
const Fork = Layer.unwrap(
  Effect.map(AnvilNode.AnvilNode, (node) =>
    Transport.layer(mainnet.pipe(Transport.http(node.httpUrl))),
  ),
).pipe(Layer.provide(FetchHttpClient.layer), Layer.provideMerge(Node));

const Uniswap = Layer.effect(
  Local,
  Effect.gen(function* () {
    const [account] = yield* Eth.accounts();
    return { deployment: uniswap, account: Effect.succeed(account!) };
  }),
).pipe(
  Layer.provideMerge(Fork),
  Layer.provideMerge(Layer.succeed(Block.Interval, "100 millis")),
  // A fork answers for mainnet, and is not mainnet: what it says is kept for this test alone.
  Layer.provideMerge(Call.caching({ shared: false })),
);

layer(Uniswap, { excludeTestServices: true, timeout: "90 seconds" })(
  "Uniswap, on a fork of mainnet",
  (it) => {
    it.effect.skipIf(!url)(
      "swaps through the real contracts, USDT included",
      () =>
        Effect.gen(function* () {
          const account = yield* (yield* Local).account;
          for (const atomic of ["supported", "none"] as const) {
            const wallet = yield* TestWallet.make({ accounts: [account], atomic });
            for (const [from, to, typed] of [
              ["ETH", "USDC", "1"],
              ["USDC", "USDT", "500"],
              ["USDT", "ETH", "400"],
            ] as const) {
              const wanted = yield* order(from, to, typed);
              const { received } = yield* swapWith(wallet, wanted);
              assert.isTrue(received >= wanted.least, `${from} to ${to}`);
            }
          }
        }),
      120_000,
    );
  },
);
