import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { BigDecimal, Config, Effect, Layer, Option, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Amount, Hash, Signer, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Alerts } from "./Alerts.ts";
import * as Keeper from "./Keeper.ts";
import { State } from "./State.ts";

/** An amount a person writes, `0.05`, in its smallest unit: `decimals` digits after the point. */
const Units = (name: string, decimals: number) =>
  Config.schema(Schema.BigDecimalFromString, name).pipe(
    Config.map((amount) => BigDecimal.scale(amount, decimals).value),
  );

const Main = Effect.gen(function* () {
  const url = yield* Config.Redacted("RPC_URL");
  const key = yield* Config.Redacted("PRIVATE_KEY");
  const webhook = yield* Config.Redacted("WEBHOOK_URL").pipe(Config.option);
  const market = {
    morpho: yield* Config.schema(Address.schema, "MORPHO").pipe(
      Config.withDefault(Address.makeUnsafe("0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb")),
    ),
    id: yield* Config.schema(Hash.schema, "MARKET_ID"),
    fromBlock: BigInt(yield* Config.Int("FROM_BLOCK")),
  };
  const maxFeePerGas = yield* Units("MAX_FEE_GWEI", 9);
  const tip = yield* Units("TIP_GWEI", 9).pipe(Config.withDefault(Amount.gwei));
  const gasPerDay = yield* Units("GAS_ETHER_PER_DAY", 18);
  const minProfit = yield* Config.schema(Schema.BigIntFromString, "MIN_PROFIT");
  const file = yield* Config.String("STATE_FILE").pipe(Config.withDefault("data/state.json"));

  yield* Keeper.run({
    market,
    minProfit,
    delivery: { maxFeePerGas, tip, patience: "36 seconds", stopWithin: "1 minute" },
  }).pipe(
    Effect.provide([
      Alerts.layer(Option.getOrUndefined(webhook)),
      State.layer(file, gasPerDay),
      Signer.privateKey(key).pipe(
        Layer.provideMerge(Transport.layer(mainnet.pipe(Transport.http(url)))),
      ),
    ]),
  );
}).pipe(Effect.provide([NodeServices.layer, FetchHttpClient.layer]));

// It ends only with an error or a bug, and with a code that is not 0: let something start it again.
NodeRuntime.runMain(Main);
