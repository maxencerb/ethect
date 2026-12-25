import { assert, describe, layer } from "@effect/vitest";
import { Deferred, Effect, Layer, Logger, Option } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport, TransportError, Tx } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Anvil, Eth } from "@ethect/core/rpc";
import { AnvilNode } from "@ethect/core/testing";
import { eventually } from "@ethect/examples-devnet";
import { incentive } from "../src/health.ts";
import { Morpho } from "../src/morpho.ts";
import {
  ALICE,
  atRisk,
  BOB,
  CAROL,
  debtOf,
  feeOf,
  holdBlocks,
  isGone,
  KEEPER,
  keeping,
  LENDER,
  local,
  makeAlerts,
  mineAtPrice,
  minedBy,
  pooled,
  pooledBecome,
  priceBecomes,
  setUp,
} from "./support.ts";

layer(local(), { buildPerTest: true, excludeTestServices: true })("sending", (it) => {
  it.effect("sends one that is stuck again, with more fees and at the same nonce", () =>
    Effect.gen(function* () {
      const world = yield* setUp();
      yield* atRisk(world, ALICE);
      yield* Effect.gen(function* () {
        yield* holdBlocks;
        yield* mineAtPrice(world, 2_800);
        const [first] = yield* pooledBecome(1);
        const [second] = yield* pooled.pipe(eventually(([sent]) => sent?.hash !== first?.hash));
        assert.strictEqual(second?.nonce, first?.nonce);
        assert.strictEqual(second?.input, first?.input);
        assert.isAbove(Number(second && feeOf(second)), Number(first && feeOf(first)));
        yield* Anvil.setAutomine(true);
        yield* Anvil.mine();
        yield* debtOf(world, ALICE).pipe(isGone);
        assert.strictEqual(yield* minedBy(KEEPER), 2);
      }).pipe(Effect.provide(keeping(world, { patience: "2 seconds" })));
    }),
  );
});

describe.runIf(process.env["NIGHT"])("at night", () => {
  layer(local(), { buildPerTest: true, excludeTestServices: true })("sending", (it) => {
    it.effect("has several liquidations on their way at once", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        yield* atRisk(world, ALICE, BOB, CAROL);
        yield* Effect.gen(function* () {
          yield* holdBlocks;
          yield* mineAtPrice(world, 2_800);
          yield* pooledBecome(3);
          yield* Anvil.mine();
          for (const account of [ALICE, BOB, CAROL]) yield* debtOf(world, account).pipe(isGone);
          assert.strictEqual(yield* minedBy(KEEPER), 4);
        }).pipe(Effect.provide(keeping(world)));
      }),
    );

    it.effect("cancels one that would revert by now", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        yield* atRisk(world, ALICE);
        yield* Effect.gen(function* () {
          yield* holdBlocks;
          yield* mineAtPrice(world, 2_800);
          yield* pooledBecome(1);
          yield* priceBecomes(world, 3_000);
          yield* pooled.pipe(eventually(([sent]) => sent?.to === KEEPER));
          yield* Anvil.setAutomine(true);
          yield* Anvil.mine();
          yield* minedBy(KEEPER).pipe(eventually((count) => count === 2));
          assert.isAbove(Number(yield* debtOf(world, ALICE)), 0);
        }).pipe(Effect.provide(keeping(world, { patience: "2 seconds" })));
      }),
    );

    it.effect("sends one again that the node dropped", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        yield* atRisk(world, ALICE);
        yield* Effect.gen(function* () {
          yield* holdBlocks;
          yield* mineAtPrice(world, 2_800);
          const [sent] = yield* pooledBecome(1);
          yield* Anvil.dropTransaction(sent!.hash);
          yield* pooledBecome(1);
          yield* Anvil.mine();
          yield* debtOf(world, ALICE).pipe(isGone);
        }).pipe(Effect.provide(keeping(world, { patience: "2 seconds" })));
      }),
    );

    it.effect("liquidates again when a reorg took a liquidation back", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        yield* atRisk(world, ALICE);
        yield* Effect.gen(function* () {
          yield* minedBy(KEEPER).pipe(eventually((count) => count === 1));
          yield* world.setPrice(2_800);
          yield* debtOf(world, ALICE).pipe(isGone);
          yield* AnvilNode.reorg(1);
          // It looks again at each block, once it knows that the first one is no more.
          yield* Anvil.mine().pipe(Effect.andThen(debtOf(world, ALICE)), isGone);
        }).pipe(Effect.provide(keeping(world, { patience: "2 seconds" })));
      }),
    );

    it.effect("knows who borrowed in a reorg that came while the node was down", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        let isDown = false;
        /** The blocks whose events were read, by their hash. */
        const read = new Set<string | null | undefined>();
        const down = new TransportError.TransportError({
          reason: { _tag: "ConnectionLost" },
          message: "The node is down",
        });
        const { httpUrl } = yield* AnvilNode.AnvilNode;
        const Unsteady = Transport.layer(
          anvil.pipe(
            Transport.http(httpUrl),
            Transport.wrap({
              request: (request, next) =>
                Effect.suspend(() => (isDown ? Effect.fail(down) : next(request))).pipe(
                  Effect.tap(() => {
                    const [filter] = (request.params ?? []) as [{ blockHash?: string }?];
                    if (request.method === "eth_getLogs") read.add(filter?.blockHash);
                    return Effect.void;
                  }),
                ),
            }),
          ),
        ).pipe(Layer.provide(FetchHttpClient.layer));
        yield* Effect.gen(function* () {
          yield* minedBy(KEEPER).pipe(eventually((count) => count === 1));
          yield* Anvil.mine(10);
          const head = yield* Eth.getBlockByNumber("latest", false);
          yield* Effect.sync(() => read.has(head?.hash)).pipe(eventually((isRead) => isRead));
          isDown = true;
          yield* Anvil.rollback(10);
          yield* atRisk(world, ALICE);
          yield* Anvil.mine(10);
          isDown = false;
          yield* world.setPrice(2_800);
          // The keeper looks at each block: one has to come after it read who borrowed.
          yield* Anvil.mine().pipe(Effect.andThen(debtOf(world, ALICE)), isGone);
        }).pipe(Effect.provide(keeping(world).pipe(Layer.provide(Unsteady))));
      }),
    );

    it.effect("says so when someone else was faster, and counts the gas", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        const alerts = yield* makeAlerts;
        yield* atRisk(world, ALICE);
        const { borrowShares } = yield* Morpho(world.market.morpho).position(
          world.market.id,
          ALICE,
        );
        yield* world.fund(LENDER, 10_000);
        yield* Effect.gen(function* () {
          yield* holdBlocks;
          yield* mineAtPrice(world, 2_800);
          yield* pooledBecome(1);
          // the same liquidation from another account, that pays the block builder more
          yield* Morpho(world.market.morpho)
            .liquidate(world.params, ALICE, 0n, borrowShares, "0x")
            .pipe((call) =>
              Tx.submit(call, {
                from: LENDER,
                fields: {
                  gas: 500_000n,
                  maxFeePerGas: 10n ** 11n,
                  maxPriorityFeePerGas: 10n ** 11n,
                },
              }),
            );
          yield* Anvil.mine();
          const [alert] = yield* alerts.sent.pipe(eventually((sent) => sent.length > 0));
          assert.include(alert, "The liquidation of");
        }).pipe(Effect.provide(keeping(world, { alerts: alerts.layer })));
      }),
    );
  });

  layer(local(), { buildPerTest: true, excludeTestServices: true })("the limits", (it) => {
    const quietly = Effect.fnUntraced(function* (
      settings: Parameters<typeof keeping>[1],
      expected: string,
    ) {
      const world = yield* setUp();
      const alerts = yield* makeAlerts;
      yield* Effect.gen(function* () {
        const sent = yield* alerts.sent.pipe(eventually((all) => all.length > 0));
        assert.include(sent[0], expected);
        // not even the approval
        assert.strictEqual(yield* minedBy(KEEPER), 0);
      }).pipe(Effect.provide(keeping(world, { ...settings, alerts: alerts.layer })));
    });

    it.effect("sends nothing when the gas budget is spent", () =>
      quietly({ gasPerDay: 1n }, "budget"),
    );

    it.effect("sends nothing when gas is over the limit", () =>
      quietly({ maxFeePerGas: 1n, tip: 1n }, "over the limit"),
    );

    it.effect("the incentive is the one of the market", () =>
      Effect.sync(() => {
        // 86%: 1 / (1 - 0.3 × 0.14)
        assert.strictEqual(incentive(860_000_000_000_000_000n), 1_043_841_336_116_910_229n);
        assert.strictEqual(incentive(0n), 1_150_000_000_000_000_000n);
      }),
    );
  });

  layer(local(), { buildPerTest: true, excludeTestServices: true })("a stop", (it) => {
    it.effect("waits for what is in flight", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        const test = yield* Effect.scope;
        const waits = yield* Deferred.make<void>();
        const Waits = Logger.layer([
          Logger.make(({ message }) => {
            if (String(message).startsWith("Stopping")) Deferred.doneUnsafe(waits, Effect.void);
          }),
        ]);
        yield* atRisk(world, ALICE);
        yield* Effect.gen(function* () {
          yield* holdBlocks;
          yield* mineAtPrice(world, 2_800);
          yield* pooledBecome(1);
          // The block that has it comes once the keeper was asked to stop.
          yield* Deferred.await(waits).pipe(Effect.andThen(Anvil.mine()), Effect.forkIn(test));
        }).pipe(Effect.provide(keeping(world, { stopWithin: "1 minute" })), Effect.provide(Waits));
        // the keeper is closed here: what it sent is mined
        assert.strictEqual(yield* debtOf(world, ALICE), 0n);
      }),
    );

    it.effect("that could not wait is made up for by the next start: nothing is sent twice", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        yield* atRisk(world, ALICE);
        const [sent] = yield* Effect.gen(function* () {
          yield* holdBlocks;
          yield* mineAtPrice(world, 2_800);
          return yield* pooledBecome(1);
        }).pipe(Effect.provide(keeping(world, { stopWithin: "100 millis" })));

        yield* Effect.gen(function* () {
          yield* Anvil.mine();
          yield* debtOf(world, ALICE).pipe(isGone);
          assert.isTrue(Option.isSome(yield* Tx.receipt(sent!.hash)));
          yield* Anvil.mine();
          assert.strictEqual(yield* minedBy(KEEPER), 2);
        }).pipe(Effect.provide(keeping(world)));
      }),
    );
  });
});
