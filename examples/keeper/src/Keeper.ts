import { Data, Effect, Latch, Schedule, Stream } from "effect";
import { Address, Amount, Block, Call, Erc20, Ev, Signer } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { Alerts } from "./Alerts.ts";
import { type DeliveryPolicy, makeDelivery } from "./deliver.ts";
import { isHealthy, liquidation } from "./health.ts";
import { type Market, Morpho, Oracle } from "./morpho.ts";

export interface KeeperOptions {
  readonly market: Market;
  readonly delivery: DeliveryPolicy;
  /** The least a liquidation must bring, in the smallest unit of the loan token. */
  readonly minProfit: bigint;
}

export class UnknownMarket extends Data.TaggedError("UnknownMarket")<{
  readonly message: string;
}> {}

/** How far back the events are read again after an outage: a reorg meanwhile is in no page. */
const REORG = 64n;

const outage = Schedule.min([Schedule.exponential("500 millis"), Schedule.spaced("10 seconds")]);

const APPROVAL = "The approval";
const liquidationOf = (borrower: Address.Address) => `The liquidation of ${borrower}`;

/**
 * Liquidates the positions of a market that are no longer healthy. Once it watches, only a bug
 * ends it: what a node or a disk does wrong is tried again.
 */
export const run = Effect.fn("Keeper")(function* ({ market, delivery, minProfit }: KeeperOptions) {
  const alerts = yield* Alerts;
  const morpho = Morpho(market.morpho);
  const me = yield* Signer.address;

  const params = yield* morpho.idToMarketParams(market.id);
  if (Address.equals(params.loanToken, Address.zero)) {
    return yield* new UnknownMarket({ message: `There is no market ${market.id}` });
  }
  const { lltv } = params;
  const loan = Erc20(params.loanToken);

  const { notes, start, resume, failure } = yield* makeDelivery(delivery);

  const borrowers = new Set<Address.Address>();
  const isRead = yield* Latch.make();
  let cursor = market.fromBlock;
  const followBorrowers = Stream.suspend(() =>
    Ev.pages(Morpho.Borrow, {
      address: market.morpho,
      args: { id: market.id },
      fromBlock: cursor,
    }),
  ).pipe(
    Stream.tapError((error) => alerts.send("node", `The node fails: ${error.message}`)),
    Stream.retry(outage),
    Stream.runForEach((page) =>
      Effect.suspend(() => {
        for (const { onBehalf } of page.events) borrowers.add(onBehalf);
        cursor = page.toBlock - REORG > market.fromBlock ? page.toBlock - REORG : market.fromBlock;
        return isRead.open;
      }),
    ),
  );

  /** Looks at every position as it is in this block, and starts what is worth it. */
  const check = Effect.fn("check")(function* (head: Block.Head) {
    const underWay = yield* notes;
    const isUnderWay = (what: string) => underWay.some((note) => note.what === what);
    const accounts = [...borrowers].filter((borrower) => !isUnderWay(liquidationOf(borrower)));
    const { price, totals, allowance, balance, positions } = yield* Call.all({
      price: Oracle(params.oracle).price(),
      totals: morpho.market(market.id),
      allowance: loan.allowance(me, market.morpho),
      balance: loan.balanceOf(me),
      positions: accounts.map((borrower) => morpho.position(market.id, borrower)),
    }).pipe(Call.block({ blockHash: head.hash }));
    const baseFee = head.baseFeePerGas ?? 0n;

    // The market takes what is repaid from this wallet.
    if (allowance < 2n ** 128n) {
      if (isUnderWay(APPROVAL)) return;
      const call = loan.approve(market.morpho, Amount.maxUint256);
      return yield* start(APPROVAL, { call, repays: 0n }, baseFee);
    }
    if (price === 0n) {
      return yield* alerts.send("price", "The oracle gives a price of 0: nothing is liquidated");
    }

    const found = accounts
      .map((borrower, i) => ({ borrower, position: positions[i]! }))
      .filter(({ position }) => !isHealthy(position, totals, { price, lltv }))
      .map(({ borrower, position }) => ({
        borrower,
        plan: liquidation(position, totals, { price, lltv }),
      }))
      .filter(({ plan }) => plan.profit >= minProfit)
      .toSorted((a, b) => (a.plan.profit > b.plan.profit ? -1 : 1));

    let available = underWay.reduce((rest, { repays }) => rest - repays, balance);
    for (const { borrower, plan } of found) {
      const { seizedAssets, repaidShares, repaid } = plan;
      if (repaid > available) {
        yield* alerts.send("funds", `Not enough of the loan token to liquidate ${borrower}`);
        continue;
      }
      const call = morpho.liquidate(params, borrower, seizedAssets, repaidShares, "0x");
      const isSent = yield* start(liquidationOf(borrower), { call, repays: repaid }, baseFee);
      if (isSent) available -= repaid;
    }
  });

  const checkEachBlock = Block.watch.pipe(
    // Always the latest block: what was decided on an older one is of no use.
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.mapEffect(check),
    Stream.tapError((error) => alerts.send("node", `The node fails: ${error.message}`)),
    Stream.retry(outage),
    Stream.runDrain,
    // A block that is looked at before the first borrowers are read would find nobody.
    (looking) => isRead.whenOpen(looking),
  );

  // Nothing new before what an earlier run left has ended.
  yield* resume;
  const [mined, known] = yield* Effect.all([
    Eth.getTransactionCount(me, "latest"),
    Eth.getTransactionCount(me, "pending"),
  ]);
  if (known > mined) {
    yield* alerts.send(
      "foreign",
      `${me} has ${known - mined} transactions pending that are not ours: which program has this key?`,
    );
  }
  yield* Effect.log(`Watching market ${market.id} as ${me}`);
  yield* Effect.all([followBorrowers, checkEachBlock, failure], {
    concurrency: "unbounded",
    discard: true,
  });
}, Effect.scoped);
