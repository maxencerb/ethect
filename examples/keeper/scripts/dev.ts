import { rm } from "node:fs/promises";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { type Address, Erc20, Signer, Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Anvil, Eth } from "@ethect/core/rpc";
import { AnvilNode, TestSigner } from "@ethect/core/testing";
import { BigDecimal, Effect, Layer, Random, Redacted, Schedule } from "effect";
import { FetchHttpClient } from "effect/http";
import { createMarket, usd } from "../contracts/deploy.ts";
import { Alerts } from "../src/Alerts.ts";
import * as Keeper from "../src/Keeper.ts";
import { node } from "../src/node.ts";
import { State } from "../src/State.ts";

const folder = "data/dev";

/** The last account of anvil. Everyone knows its key: it is worth nothing elsewhere. */
const key = Redacted.make("0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6");

const show = (units: bigint, decimals: number) =>
  BigDecimal.format(
    BigDecimal.round(BigDecimal.make(units, decimals), { scale: 2, mode: "floor" }),
  );

/** A market with borrowers on it, and a price of ether that goes up and down. */
const World = Effect.gen(function* () {
  yield* Effect.promise(() => rm(folder, { recursive: true, force: true }));
  const [lender, ...others] = yield* Eth.accounts();
  const borrowers = others.slice(0, 6);
  const keeper = others.at(-1)!;
  const world = yield* createMarket(lender!);
  yield* world.fund(keeper, 100_000);

  /** The closer to the 2,580 dollars an ether allows, the sooner the price gets them. */
  const borrow = (borrower: Address.Address) =>
    Effect.flatMap(Random.nextIntBetween(1_800, 2_550), (dollars) =>
      world.borrow(borrower, { ether: 1, dollars }),
    );
  yield* Effect.forEach(borrowers, borrow);
  yield* Anvil.setIntervalMining(2);

  const { loanToken, collateralToken } = world.params;
  let price = 3_000;
  let falling = true;
  yield* Effect.gen(function* () {
    price += falling ? -40 : 80;
    if (price <= 2_200) falling = false;
    if (price >= 3_000) {
      falling = true;
      yield* Effect.forEach(borrowers, borrow, { concurrency: "unbounded" });
    }
    yield* world.setPrice(price);
    const [dollars, ether] = yield* Effect.all([
      Erc20(loanToken).balanceOf(keeper),
      Erc20(collateralToken).balanceOf(keeper),
    ]);
    yield* Effect.log(
      `Ether is at ${price} dollars. The keeper has ${show(dollars, 6)} USDC and ${show(ether, 18)} WETH`,
    );
  }).pipe(
    Effect.catch((error) => Effect.logWarning(`The price did not move: ${error.message}`)),
    Effect.repeat(Schedule.spaced("2 seconds")),
    Effect.forkScoped,
  );

  return Keeper.layer({
    market: world.market,
    minProfit: usd(1),
    delivery: { maxFeePerGas: 100n * 10n ** 9n, tip: 10n ** 9n, patience: "10 seconds" },
    stopWithin: "10 seconds",
  }).pipe(
    Layer.provide([
      Alerts.layer(undefined),
      State.layer(`${folder}/state.json`, 10n ** 18n),
      Signer.privateKey(key, { nonces: Signer.Nonces.pipelined({ inFlight: 8 }) }),
    ]),
  );
}).pipe(Layer.unwrap);

const Dev = Effect.map(AnvilNode.make(), ({ httpUrl }) =>
  World.pipe(
    Layer.provide(TestSigner.layer({ unattended: true })),
    Layer.provide(Transport.layer(node(anvil, httpUrl))),
  ),
).pipe(Layer.unwrap, Layer.provide([NodeServices.layer, FetchHttpClient.layer]));

NodeRuntime.runMain(Layer.launch(Dev));
