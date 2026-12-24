import { Data, type Duration, Effect, FiberMap, Layer, Schedule, Stream } from "effect";
import { Address, Block, Call, Erc20, Ev, Signer, Tx } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { Alerts } from "./Alerts.ts";
import { type DeliveryPolicy, follow } from "./deliver.ts";
import { feesFor } from "./fees.ts";
import { isHealthy, type Liquidation, liquidation } from "./health.ts";
import { type Market, Morpho, Oracle } from "./morpho.ts";
import { costAtMost, type InFlight, State } from "./State.ts";

export interface KeeperOptions {
  readonly market: Market;
  readonly delivery: DeliveryPolicy;
  /** The least a liquidation must bring, in the smallest unit of the loan token. */
  readonly minProfit: bigint;
  /** How long a stop waits for what is in flight. */
  readonly stopWithin: Duration.Input;
}

export class UnknownMarket extends Data.TaggedError("UnknownMarket")<{
  readonly message: string;
}> {}

/** How far back the events are read again after an outage: a reorg meanwhile is in no page. */
const REORG = 64n;

const outage = Schedule.min([Schedule.exponential("500 millis"), Schedule.spaced("10 seconds")]);

const make = Effect.fn("Keeper")(function* (options: KeeperOptions) {
  const { market, delivery, minProfit, stopWithin } = options;
  const state = yield* State;
  const alerts = yield* Alerts;
  const morpho = Morpho(market.morpho);
  const me = yield* Signer.address;

  const params = yield* morpho.idToMarketParams(market.id);
  if (Address.equals(params.loanToken, Address.zero)) {
    return yield* new UnknownMarket({ message: `There is no market ${market.id}` });
  }
  const { lltv } = params;
  const loan = Erc20(params.loanToken);

  // The market takes what is repaid from this wallet.
  if ((yield* loan.allowance(me, market.morpho)) < 2n ** 128n) {
    yield* Effect.log("Approving the market to take the loan token");
    yield* loan.approve(market.morpho, 2n ** 256n - 1n).pipe(Tx.send);
  }

  /** One fiber per borrower whose liquidation is under way. */
  const underWay = yield* FiberMap.make<Address.Address, void, never>();
  /** What each of them takes from the wallet. */
  const committed = new Map<Address.Address, bigint>();

  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      const count = yield* FiberMap.size(underWay);
      if (count === 0) return;
      yield* Effect.log(`Stopping: waiting for ${count} transactions`);
      yield* FiberMap.awaitEmpty(underWay).pipe(Effect.timeoutOption(stopWithin));
      const left = yield* FiberMap.size(underWay);
      if (left > 0) yield* Effect.log(`${left} are left: the next start waits for them`);
    }),
  );

  /** Waits for a transaction to end, and counts what it cost. */
  const finish = Effect.fnUntraced(function* (entry: InFlight) {
    const { borrower } = entry;
    const outcome = yield* follow(entry, delivery);
    const receipt = outcome._tag === "Lost" ? undefined : outcome.receipt;
    yield* state.settle(
      borrower,
      receipt ? receipt.gasUsed * (receipt.effectiveGasPrice ?? 0n) : 0n,
    );
    if (outcome._tag !== "Mined") {
      yield* alerts.send(`failed:${borrower}`, `${borrower} was not liquidated: ${outcome.why}`);
    } else if (outcome.receipt.to !== me) {
      yield* Effect.log(`${borrower}: liquidated in block ${outcome.receipt.blockNumber}`);
    }
  });

  const liquidate = Effect.fnUntraced(function* (
    borrower: Address.Address,
    { seizedAssets, repaidShares }: Liquidation,
    baseFee: bigint,
  ) {
    const fees = feesFor(baseFee, delivery);
    if (fees === undefined) {
      return yield* alerts.send("gas", `Gas is over the limit: ${borrower} is left as it is`);
    }
    const call = morpho.liquidate(params, borrower, seizedAssets, repaidShares, "0x");
    const { gas } = yield* Tx.simulate([call], { from: me, method: "simulateV1" });
    // A fifth more than it takes now: the state can be another one when it is mined.
    const fields = { ...fees, gas: (gas[0]! * 6n) / 5n };
    if (!(yield* state.reserve(borrower, costAtMost(fields)))) {
      return yield* alerts.send("budget", "The gas budget of the day is spent: nothing is sent");
    }
    const { to, data } = yield* Call.encode(call);
    const entry = yield* Tx.submit(call, { fields }).pipe(
      Effect.tapError(() => state.settle(borrower, 0n)),
      Effect.map((pending): InFlight => ({ borrower, to: to!, data, pending })),
      Effect.tap(state.put),
      // A stop does not come between the send and the note of it.
      Effect.uninterruptible,
    );
    yield* Effect.log(`${borrower}: liquidation sent`);
    yield* finish(entry);
  });

  /** Runs what is about a borrower on the side, unless something is under way for them. */
  const start = <E extends { readonly message: string }, R>(
    borrower: Address.Address,
    work: Effect.Effect<void, E, R>,
  ) =>
    FiberMap.run(
      underWay,
      borrower,
      work.pipe(
        Effect.catch((error) =>
          alerts.send(`failed:${borrower}`, `${borrower} was not liquidated: ${error.message}`),
        ),
        Effect.ensuring(Effect.sync(() => committed.delete(borrower))),
      ),
      { onlyIfMissing: true },
    );

  // What a run before this one left.
  const left = yield* state.inFlight;
  for (const entry of left) yield* start(entry.borrower, finish(entry));
  const mined = yield* Eth.getTransactionCount(me, "latest");
  const known = yield* Eth.getTransactionCount(me, "pending");
  if (known - mined > left.length) {
    yield* alerts.send(
      "foreign",
      `${me} has ${known - mined} transactions pending, and ${left.length} are ours: is another program using this key?`,
    );
  }

  const borrowers = new Set<Address.Address>();
  let cursor = market.fromBlock;
  yield* Stream.suspend(() =>
    Ev.pages(Morpho.Borrow, {
      address: market.morpho,
      args: { id: market.id },
      fromBlock: cursor,
    }),
  ).pipe(
    Stream.tapError((error) => alerts.send("node", `The node fails: ${error.message}`)),
    Stream.retry(outage),
    Stream.runForEach((page) =>
      Effect.sync(() => {
        for (const { onBehalf } of page.events) borrowers.add(onBehalf);
        cursor = page.toBlock - REORG > market.fromBlock ? page.toBlock - REORG : market.fromBlock;
      }),
    ),
    Effect.forkScoped,
  );

  /** Looks at every position as it is in this block, and starts what is worth it. */
  const check = Effect.fn("check")(function* (head: Block.Head) {
    const accounts = [...borrowers].filter((borrower) => !FiberMap.hasUnsafe(underWay, borrower));
    const { price, totals, balance, positions } = yield* Effect.all(
      {
        price: Oracle(params.oracle).price(),
        totals: morpho.market(market.id),
        balance: loan.balanceOf(me),
        positions: Call.all(accounts.map((borrower) => morpho.position(market.id, borrower))),
      },
      { concurrency: "unbounded" },
    ).pipe(Call.block({ blockHash: head.hash }));

    const found = accounts
      .map((borrower, i) => ({ borrower, position: positions[i]! }))
      .filter(({ position }) => !isHealthy(position, totals, { price, lltv }))
      .map(({ borrower, position }) => ({
        borrower,
        plan: liquidation(position, totals, { price, lltv }),
      }))
      .filter(({ plan }) => plan.profit >= minProfit)
      .toSorted((a, b) => (a.plan.profit > b.plan.profit ? -1 : 1));

    let available = [...committed.values()].reduce((rest, each) => rest - each, balance);
    for (const { borrower, plan } of found) {
      if (plan.repaid > available) {
        yield* alerts.send("funds", `Not enough of the loan token to liquidate ${borrower}`);
        continue;
      }
      available -= plan.repaid;
      committed.set(borrower, plan.repaid);
      yield* start(borrower, liquidate(borrower, plan, head.baseFeePerGas ?? 0n));
    }
  });

  yield* Block.watch.pipe(
    // Always the latest block: what was decided on an older one is of no use.
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.mapEffect(check),
    Stream.tapError((error) => alerts.send("node", `The node fails: ${error.message}`)),
    Stream.retry(outage),
    Stream.runDrain,
    Effect.forkScoped,
  );
  yield* Effect.log(`Watching market ${market.id} as ${me}`);
});

/** Liquidates the positions of a market that are no longer healthy, until its layer is closed. */
export const layer = (options: KeeperOptions) => Layer.effectDiscard(make(options));
