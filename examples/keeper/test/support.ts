import { join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { type Duration, Effect, Layer, Redacted, Ref } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Signer } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { eventually, Local, temporaryFolder } from "@ethect/examples-devnet";
import { createMarket, usd, type World } from "../contracts/deploy.ts";
import { Alerts } from "../src/Alerts.ts";
import * as Keeper from "../src/Keeper.ts";
import { Morpho } from "../src/morpho.ts";
import { node } from "../src/node.ts";
import { State } from "../src/State.ts";

/** The accounts of every anvil: the first ones borrow and lend, the last is the keeper. */
export const LENDER = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
export const ALICE = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
export const BOB = Address.makeUnsafe("0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC");
export const CAROL = Address.makeUnsafe("0x90F79bf6EB2c4f870365E785982E1f101E93b906");
export const KEEPER = Address.makeUnsafe("0xa0Ee7A142d267C1f36714E4a8F75612F20a79720");
/** Known to everyone: it is printed by anvil. */
const KEEPER_KEY = Redacted.make(
  "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6",
);

/** A fresh node, or a fork of mainnet. */
export const local = (fork?: string) =>
  Layer.mergeAll(Local.chain(anvil, { node, fork }), NodeServices.layer, FetchHttpClient.layer);

/** A market with a keeper that has dollars, and the file it keeps its state in. */
export const setUp = Effect.gen(function* () {
  const world = yield* createMarket(LENDER);
  yield* world.fund(KEEPER, 1_000_000);
  return { ...world, file: yield* temporaryFile };
});

export const temporaryFile = Effect.map(temporaryFolder, (folder) => join(folder, "state.json"));

/** The texts of the alerts that were sent. */
export const makeAlerts = Effect.map(Ref.make<ReadonlyArray<string>>([]), (sent) => ({
  sent: Ref.get(sent),
  layer: Layer.succeed(Alerts)({
    send: (_topic, text) => Ref.update(sent, (all) => [...all, text]),
  }),
}));

type Settings = Partial<Keeper.KeeperOptions["delivery"]> & {
  readonly gasPerDay?: bigint;
  readonly minProfit?: bigint;
  readonly stopWithin?: Duration.Input;
  readonly alerts?: Layer.Layer<Alerts>;
};

const gwei = 10n ** 9n;

/** The keeper on that market, for as long as the effect it is provided to runs. */
export const keeping = (
  world: Pick<World, "market"> & { readonly file: string },
  settings: Settings = {},
) =>
  Keeper.layer({
    market: world.market,
    minProfit: settings.minProfit ?? usd(1),
    delivery: {
      maxFeePerGas: settings.maxFeePerGas ?? 100n * gwei,
      tip: settings.tip ?? gwei,
      patience: settings.patience ?? "10 seconds",
    },
    stopWithin: settings.stopWithin ?? "5 seconds",
  }).pipe(
    Layer.provide([
      settings.alerts ?? Layer.succeed(Alerts)({ send: () => Effect.void }),
      State.layer(world.file, settings.gasPerDay ?? 10n ** 18n),
      Signer.privateKey(KEEPER_KEY, { nonces: Signer.Nonces.pipelined({ inFlight: 8 }) }),
    ]),
  );

/** What an account still owes, in shares: none once it was liquidated. */
export const debtOf = ({ market }: Pick<World, "market">, account: Address.Address) =>
  Effect.map(
    Morpho(market.morpho).position(market.id, account),
    ({ borrowShares }) => borrowShares,
  );

export const isGone = eventually((shares: bigint) => shares === 0n);
