import { rm } from "node:fs/promises";
import { NodeRuntime } from "@effect/platform-node";
import { Effect, Layer, Random, Schedule } from "effect";
import { Chain, Erc20, Erc4626, Transport, Tx } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Anvil, Eth } from "@ethect/core/rpc";
import { AnvilNode } from "@ethect/core/testing";
import { Addresses, Devnet, Local } from "@ethect/examples-devnet";
import { App } from "../src/app.ts";
import { node } from "../src/node.ts";
import type { Source } from "../src/source.ts";

const port = 4000;
const folder = "data/dev";

const first = Chain.make({ ...anvil, name: "Anvil 1" });
const second = Chain.make({ ...anvil, id: 31_338, name: "Anvil 2" });

const { USDC, STEAKHOUSE_USDC: VAULT } = Addresses;
const usdc = Erc20(USDC);
const vault = Erc4626(VAULT);

/** The contracts of the devnet, with a little history: what the indexer finds when it starts. */
const history = Effect.gen(function* () {
  yield* Devnet.setUp();
  const fromBlock = (yield* Eth.blockNumber()) + 1n;
  const [alice] = yield* Eth.accounts();
  yield* Tx.send(Devnet.Dollar(USDC).mint(alice!, Devnet.DEAL));
  yield* Tx.send(usdc.approve(VAULT, Devnet.DEAL));
  for (let i = 1n; i <= 20n; i++) yield* Tx.send(vault.deposit(i * Devnet.DOLLAR, alice!));
  return fromBlock;
});

/** Someone deposits, withdraws or pays someone else. */
const trade = Effect.gen(function* () {
  const [alice, ...others] = yield* Eth.accounts();
  const amount = BigInt(yield* Random.nextIntBetween(1, 5_000_000));
  const someone = yield* Random.choice(others);
  const call = yield* Random.choice([
    usdc.transfer(someone, amount),
    vault.deposit(amount, alice!),
    vault.withdraw(amount, someone, alice!),
  ]);
  yield* Tx.send(call);
});

/** What happens on the two chains, and the indexer that follows it. */
const Dev = Effect.gen(function* () {
  yield* Effect.promise(() => rm(folder, { recursive: true, force: true }));
  const sources: Array<Source> = [];
  for (const chain of [first, second]) {
    const fromBlock = yield* history.pipe(Transport.on(chain));
    for (const address of [USDC, VAULT]) sources.push({ chainId: chain.id, address, fromBlock });
    yield* Anvil.setIntervalMining(2).pipe(Transport.on(chain));
    yield* trade.pipe(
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
}).pipe(Layer.unwrap, Layer.provide(Local.chains([first, second], { node })));

NodeRuntime.runMain(Layer.launch(Dev));
