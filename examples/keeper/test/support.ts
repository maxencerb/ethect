import { join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Effect, Fiber, Layer, Ref } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Amount, Signer } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Anvil, Eth, Txpool } from "@ethect/core/rpc";
import { TestSigner } from "@ethect/core/testing";
import { eventually, Local, temporaryFolder } from "@ethect/examples-devnet";
import { createMarket, priceOf, usd, type World } from "../contracts/deploy.ts";
import { Alerts } from "../src/Alerts.ts";
import * as Keeper from "../src/Keeper.ts";
import { Morpho } from "../src/morpho.ts";
import { State } from "../src/State.ts";

/** The accounts of every anvil: the first ones borrow and lend, the last is the keeper. */
export const LENDER = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
export const ALICE = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
export const BOB = Address.makeUnsafe("0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC");
export const CAROL = Address.makeUnsafe("0x90F79bf6EB2c4f870365E785982E1f101E93b906");
export const KEEPER = Address.makeUnsafe("0xa0Ee7A142d267C1f36714E4a8F75612F20a79720");

/** A fresh node, or a fork of mainnet. */
export const local = (fork?: string) =>
  Layer.mergeAll(Local.chain(anvil, { fork }), NodeServices.layer, FetchHttpClient.layer);

/** A market with a keeper that has dollars, and the file it keeps its state in. */
export const setUp = Effect.fnUntraced(function* (dollars = 1_000_000) {
  const world = yield* createMarket(LENDER);
  yield* world.fund(KEEPER, dollars);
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
  readonly alerts?: Layer.Layer<Alerts>;
  /** The account of anvil that is the keeper: the last one by default. */
  readonly account?: number;
};

type Kept = Pick<World, "market"> & { readonly file: string };

/** The keeper on that market, until it ends. */
export const keep = (
  world: Kept,
  { gasPerDay, minProfit, alerts, account = 9, ...delivery }: Settings = {},
) =>
  Keeper.run({
    market: world.market,
    minProfit: minProfit ?? usd(1),
    delivery: {
      maxFeePerGas: 100n * Amount.gwei,
      tip: Amount.gwei,
      patience: "10 seconds",
      stopWithin: "5 seconds",
      ...delivery,
    },
  }).pipe(
    Effect.provide([
      alerts ?? Layer.succeed(Alerts)({ send: () => Effect.void }),
      State.layer(world.file, gasPerDay ?? Amount.ether),
      Signer.privateKey(TestSigner.keys[account]!),
    ]),
  );

/** The keeper on that market, for as long as the effect it is provided to runs. */
export const keeping = (world: Kept, settings?: Settings) =>
  Layer.effectDiscard(Effect.forkScoped(keep(world, settings)));

/** What an account still owes, in shares: none once it was liquidated. */
export const debtOf = ({ market }: Pick<World, "market">, account: Address.Address) =>
  Effect.map(
    Morpho(market.morpho).position(market.id, account),
    ({ borrowShares }) => borrowShares,
  );

export const isGone = eventually((shares: bigint) => shares === 0n);

/** Changes the price with no transaction: nothing is mined, and what is stuck stays stuck. */
export const priceBecomes = (world: World, dollars: number) =>
  Anvil.setStorageAt(world.params.oracle, "0x0", `0x${priceOf(dollars).toString(16)}`);

/**
 * Mines a block that sets the price, once blocks are held. The keeper learns of the price with that
 * block and not before: what it sends for it stays in the pool, whatever it was doing.
 */
export const mineAtPrice = Effect.fnUntraced(function* (world: World, dollars: number) {
  const set = yield* Effect.forkChild(world.setPrice(dollars));
  yield* Txpool.status().pipe(eventually(({ pending }) => pending === 1));
  yield* Anvil.mine();
  yield* Fiber.join(set);
});

/** What the keeper has in the pool, also what pays too little for the next block. */
export const pooled = Effect.map(Txpool.contentFrom(KEEPER), ({ pending, queued }) => [
  ...Object.values(pending),
  ...Object.values(queued),
]);

export const feeOf = (sent: object) => ("maxFeePerGas" in sent ? sent.maxFeePerGas : undefined);

export const pooledBecome = (count: number) =>
  pooled.pipe(eventually((all) => all.length === count));

export const minedBy = (account: Address.Address) => Eth.getTransactionCount(account, "latest");

/** The keeper is up, and from now on a block is mined only when the test says so. */
export const holdBlocks = Effect.gen(function* () {
  // its first transaction is the approval
  yield* minedBy(KEEPER).pipe(eventually((count) => count === 1));
  yield* Anvil.setAutomine(false);
});

export const atRisk = (world: World, ...borrowers: ReadonlyArray<Address.Address>) =>
  Effect.forEach(borrowers, (borrower) => world.borrow(borrower, { ether: 1, dollars: 2_500 }));
