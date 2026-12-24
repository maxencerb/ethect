import { rm } from "node:fs/promises";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { type Address, Chain, Erc20, Erc4626, Transport, Tx } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Anvil, Eth } from "@ethect/core/rpc";
import { AnvilNode, TestSigner } from "@ethect/core/testing";
import { Effect, Layer, Random, Schedule } from "effect";
import { FetchHttpClient } from "effect/http";
import { deployToken, deployVault, Mintable } from "../contracts/deploy.ts";
import { App } from "../src/app.ts";
import { node } from "../src/node.ts";
import type { Source } from "../src/source.ts";

const port = 4000;
const folder = "data/dev";

const first = Chain.make({ ...anvil, name: "Anvil 1" });
const second = Chain.make({ ...anvil, id: 31_338, name: "Anvil 2" });

/** A token and a vault, with a little history: what the indexer finds when it starts. */
const deployAll = Effect.gen(function* () {
  const token = yield* deployToken("USD Coin", "USDC", 6);
  const vault = yield* deployVault(token.address, "USDC Vault", "vUSDC");
  const [alice] = yield* Eth.accounts();
  yield* Mintable(token.address).mint(alice!, 1_000_000_000_000n).pipe(Tx.send);
  yield* Erc20(token.address).approve(vault.address, 1_000_000_000_000n).pipe(Tx.send);
  for (let i = 1n; i <= 20n; i++) {
    yield* Erc4626(vault.address)
      .deposit(i * 1_000_000n, alice!)
      .pipe(Tx.send);
  }
  return { token, vault };
});

/** Someone deposits, withdraws or pays someone else. */
const trade = Effect.fn("trade")(function* (token: Address.Address, vault: Address.Address) {
  const [alice, ...others] = yield* Eth.accounts();
  const amount = BigInt(yield* Random.nextIntBetween(1, 5_000_000));
  const someone = yield* Random.choice(others);
  const call = yield* Random.choice([
    Erc20(token).transfer(someone, amount),
    Erc4626(vault).deposit(amount, alice!),
    Erc4626(vault).withdraw(amount, someone, alice!),
  ]);
  yield* Tx.send(call);
});

/** What happens on the two chains, and the indexer that follows it. */
const World = Effect.gen(function* () {
  yield* Effect.promise(() => rm(folder, { recursive: true, force: true }));
  const sources: Array<Source> = [];
  for (const chain of [first, second]) {
    const { token, vault } = yield* deployAll.pipe(Transport.on(chain));
    sources.push({ chainId: chain.id, ...token }, { chainId: chain.id, ...vault });
    yield* Anvil.setIntervalMining(2).pipe(Transport.on(chain));
    yield* trade(token.address, vault.address).pipe(
      Effect.catch((error) => Effect.logWarning(`A trade on ${chain.name}: ${error.message}`)),
      Effect.repeat(Schedule.spaced("3 seconds")),
      Transport.on(chain),
      Effect.forkScoped,
    );
  }
  yield* AnvilNode.reorg(3).pipe(
    Effect.andThen(Effect.log(`${first.name} replaced its last 3 blocks`)),
    Effect.delay("20 seconds"),
    Effect.forever,
    Transport.on(first),
    Effect.forkScoped,
  );

  const [alice] = yield* Eth.accounts().pipe(Transport.on(first));
  yield* Effect.log(
    [
      "Try:",
      `  curl 'localhost:${port}/status'`,
      `  curl 'localhost:${port}/balances/${alice}'`,
      `  curl 'localhost:${port}/transfers?chain=${first.id}&limit=5'`,
      `  curl 'localhost:${port}/vault-events?chain=${second.id}&account=${alice}'`,
    ].join("\n"),
  );
  return App({ sources, database: `${folder}/indexer.db`, port });
}).pipe(Layer.unwrap);

const Dev = Effect.gen(function* () {
  const [one, two] = yield* Effect.all([
    AnvilNode.make(),
    AnvilNode.make({ args: ["--chain-id", String(second.id)] }),
  ]);
  return World.pipe(
    Layer.provide([
      Transport.chains([node(first, one.httpUrl), node(second, two.httpUrl)]),
      TestSigner.layer({ unattended: true }),
    ]),
  );
}).pipe(Layer.unwrap, Layer.provide([NodeServices.layer, FetchHttpClient.layer]));

NodeRuntime.runMain(Layer.launch(Dev));
