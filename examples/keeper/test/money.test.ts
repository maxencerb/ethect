import { readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { assert, describe, layer } from "@effect/vitest";
import { Cause, Effect, Exit, Fiber, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Amount, type Hex, RpcError, Transport, TransportError } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Anvil, Eth } from "@ethect/core/rpc";
import { AnvilNode } from "@ethect/core/testing";
import { eventually } from "@ethect/examples-devnet";
import { Alerts } from "../src/Alerts.ts";
import {
  ALICE,
  atRisk,
  BOB,
  debtOf,
  feeOf,
  holdBlocks,
  isGone,
  keep,
  KEEPER,
  keeping,
  local,
  makeAlerts,
  mineAtPrice,
  minedBy,
  pooled,
  pooledBecome,
  priceBecomes,
  setUp,
} from "./support.ts";

/** A block with nothing in it: its base fee is over what the keeper has sent with. */
const emptyBlock = Effect.gen(function* () {
  yield* Anvil.setNextBlockBaseFeePerGas(50n * Amount.gwei);
  yield* Anvil.mine();
});

/** What the keeper has written down. */
const saved = ({ file }: { readonly file: string }) =>
  Effect.sync((): { readonly spent: string; readonly notes: ReadonlyArray<unknown> } =>
    JSON.parse(readFileSync(file, "utf8")),
  );

/** The keeper sees each block, and this long after the last one it has done what it does. */
const calm = Effect.sleep("2 seconds");

/**
 * A node that keeps the raw transactions it is given, and may lose its answer to them. It is slow to
 * say who borrowed.
 */
const recorded = Effect.fnUntraced(function* (losesAnswers = false) {
  const raws: Array<Hex.Hex> = [];
  const { httpUrl } = yield* AnvilNode.AnvilNode;
  const lost = new TransportError.TransportError({
    reason: { _tag: "ConnectionLost" },
    message: "The answer was lost",
  });
  const network = Transport.layer(
    anvil.pipe(
      Transport.http(httpUrl),
      Transport.wrap({
        request: (request, next) => {
          if (request.method === "eth_getLogs") return Effect.delay(next(request), "500 millis");
          if (request.method !== "eth_sendRawTransaction") return next(request);
          raws.push((request.params as [Hex.Hex])[0]);
          const isFirst = raws.filter((raw) => raw === raws.at(-1)).length === 1;
          return losesAnswers && isFirst
            ? Effect.andThen(Effect.ignore(next(request)), Effect.fail(lost))
            : next(request);
        },
      }),
    ),
  ).pipe(Layer.provide(FetchHttpClient.layer));
  return { raws, network };
});

/**
 * A node that has the state of the last block alone, as a full node has after an hour. It cannot say
 * which transaction used a nonce back then: the notes have to.
 */
const forgetful = Effect.map(AnvilNode.AnvilNode, ({ httpUrl }) =>
  Transport.layer(
    anvil.pipe(
      Transport.http(httpUrl),
      Transport.wrap({
        request: (request, next) => {
          const [, block] = request.params as ReadonlyArray<unknown>;
          const isOld =
            request.method === "eth_getTransactionCount" && String(block).startsWith("0x");
          return isOld || request.method === "eth_getTransactionBySenderAndNonce"
            ? Effect.fail(RpcError.fromWire({ code: -32000, message: "missing trie node" }))
            : next(request);
        },
      }),
    ),
  ).pipe(Layer.provide(FetchHttpClient.layer)),
);

layer(local(), { buildPerTest: true, excludeTestServices: true })("the money", (it) => {
  it.effect("does not spend again after a restart what is on its way", () =>
    Effect.gen(function* () {
      // enough for one of the two
      const world = yield* setUp(3_000);
      yield* atRisk(world, ALICE, BOB);
      const { raws, network } = yield* recorded();
      const run = Effect.provide(
        keeping(world, { patience: "1 minute", stopWithin: "0 millis" }).pipe(
          Layer.provide(network),
        ),
      );
      yield* Effect.gen(function* () {
        yield* holdBlocks;
        yield* mineAtPrice(world, 2_800);
        yield* pooledBecome(1);
      }).pipe(run);

      yield* Effect.gen(function* () {
        // it knows who borrowed, then sees new blocks
        yield* calm;
        for (let i = 0; i < 3; i++) yield* emptyBlock;
        yield* calm;
        // the approval and one liquidation
        assert.strictEqual(new Set(raws).size, 2);
      }).pipe(run);
    }),
  );
});

describe.runIf(process.env["NIGHT"])("at night", () => {
  layer(local(), { buildPerTest: true, excludeTestServices: true })("the money", (it) => {
    it.effect("ends when it cannot read its notes, and leaves them", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        const cut = '{"day":"2026-01-31","spent":"0","notes":[{"nonce":1,"wh';
        yield* Effect.promise(() => writeFile(world.file, cut));
        const error = yield* Effect.flip(keep(world));
        assert.include(error.message, `${world.file} cannot be read`);
        assert.strictEqual(readFileSync(world.file, "utf8"), cut);
      }),
    );

    it.effect("does not start with the notes of another key", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        yield* atRisk(world, ALICE);
        yield* Effect.gen(function* () {
          yield* holdBlocks;
          yield* mineAtPrice(world, 2_800);
          yield* pooledBecome(1);
        }).pipe(Effect.provide(keeping(world, { patience: "1 minute", stopWithin: "0 millis" })));

        const before = yield* saved(world);
        const error = yield* Effect.flip(keep(world, { account: 8, patience: "2 seconds" }));
        assert.include(error.message, Address.checksum(KEEPER));
        assert.deepStrictEqual(yield* saved(world), before);
      }),
    );

    it.effect("sends nothing that it could not note down", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        const alerts = yield* makeAlerts;
        yield* atRisk(world, ALICE);
        yield* Effect.gen(function* () {
          yield* holdBlocks;
          yield* saved(world).pipe(eventually(({ notes }) => notes.length === 0));
          // a folder where the file is written first: every write fails
          yield* Effect.promise(() => mkdir(`${world.file}.tmp`));
          yield* mineAtPrice(world, 2_800);
          const [alert] = yield* alerts.sent.pipe(eventually((sent) => sent.length > 0));
          assert.include(alert, "was not sent");
          yield* emptyBlock;
          yield* emptyBlock;
          yield* calm;
          assert.deepStrictEqual(yield* pooled, []);

          yield* Effect.promise(() => rm(`${world.file}.tmp`, { recursive: true }));
          yield* emptyBlock;
          yield* pooledBecome(1);
        }).pipe(Effect.provide(keeping(world, { alerts: alerts.layer, stopWithin: "0 millis" })));
      }),
    );

    it.effect("asks again with the same bytes when an answer is lost", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        yield* atRisk(world, ALICE);
        const { raws, network } = yield* recorded(true);
        yield* Effect.gen(function* () {
          yield* holdBlocks;
          yield* mineAtPrice(world, 2_800);
          yield* pooledBecome(1);
          for (let i = 0; i < 3; i++) yield* emptyBlock;
          yield* calm;
          // the approval and the liquidation, and nothing else
          assert.strictEqual(new Set(raws).size, 2);
        }).pipe(
          Effect.provide(
            keeping(world, { patience: "1 minute", stopWithin: "0 millis" }).pipe(
              Layer.provide(network),
            ),
          ),
        );
      }),
    );

    it.effect("knows after a restart every version it ever sent, and counts what it cost", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        const alerts = yield* makeAlerts;
        yield* atRisk(world, ALICE);
        const { raws, network } = yield* recorded();
        const [second] = yield* Effect.gen(function* () {
          yield* holdBlocks;
          yield* mineAtPrice(world, 2_800);
          const [first] = yield* pooledBecome(1);
          return yield* pooled.pipe(eventually(([sent]) => sent?.hash !== first?.hash));
        }).pipe(
          Effect.provide(
            keeping(world, { patience: "2 seconds", stopWithin: "0 millis" }).pipe(
              Layer.provide(network),
            ),
          ),
        );
        // the first version is the one that is mined, while nothing runs
        yield* Anvil.dropTransaction(second!.hash);
        yield* Eth.sendRawTransaction(raws[1]!);
        yield* Anvil.mine();
        assert.strictEqual(yield* debtOf(world, ALICE), 0n);

        const { spent } = yield* saved(world);
        yield* Anvil.mine().pipe(
          Effect.andThen(saved(world)),
          eventually(({ notes }) => notes.length === 0),
          Effect.provide(
            keeping(world, { alerts: alerts.layer }).pipe(Layer.provide(yield* forgetful)),
          ),
        );
        assert.isAbove(Number((yield* saved(world)).spent), Number(spent));
        assert.deepStrictEqual(yield* alerts.sent, []);
      }),
    );

    it.effect("gets past an earlier version that reverted", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        const alerts = yield* makeAlerts;
        yield* atRisk(world, ALICE);
        const { raws, network } = yield* recorded();
        yield* Effect.gen(function* () {
          yield* holdBlocks;
          yield* mineAtPrice(world, 2_800);
          const [first] = yield* pooledBecome(1);
          const [second] = yield* pooled.pipe(eventually(([sent]) => sent?.hash !== first?.hash));
          // the first version is the one that is mined, and Alice is out of danger by then
          yield* priceBecomes(world, 3_000);
          yield* Anvil.dropTransaction(second!.hash);
          yield* Eth.sendRawTransaction(raws[1]!);
          yield* Anvil.mine();
          yield* Anvil.setAutomine(true);
          const sent = yield* Anvil.mine().pipe(
            Effect.andThen(alerts.sent),
            eventually((all) => all.length > 0),
          );
          assert.include(sent[0], "position is healthy");

          yield* world.setPrice(2_800);
          yield* debtOf(world, ALICE).pipe(isGone);
        }).pipe(
          Effect.provide(
            keeping(world, { alerts: alerts.layer, patience: "4 seconds" }).pipe(
              Layer.provide(network),
            ),
          ),
        );
      }),
    );

    it.effect("fills a nonce that nobody uses any more", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        yield* atRisk(world, ALICE);
        yield* Effect.gen(function* () {
          yield* holdBlocks;
          yield* mineAtPrice(world, 2_800);
          yield* pooledBecome(1);
          // as after a reorg that took the approval back, and left it out
          yield* Anvil.setNonce(KEEPER, 0);
          yield* Anvil.setAutomine(true);
          yield* debtOf(world, ALICE).pipe(isGone);
          assert.strictEqual(yield* minedBy(KEEPER), 2);
        }).pipe(Effect.provide(keeping(world, { patience: "2 seconds" })));
      }),
    );

    it.effect("fills after a restart a nonce that a reorg left unused", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        yield* atRisk(world, ALICE);
        yield* Effect.gen(function* () {
          yield* holdBlocks;
          yield* mineAtPrice(world, 2_800);
          yield* pooledBecome(1);
        }).pipe(Effect.provide(keeping(world, { stopWithin: "0 millis" })));
        // the approval is taken back: its bytes are in no note any more
        yield* Anvil.setNonce(KEEPER, 0);
        yield* Anvil.setAutomine(true);
        yield* debtOf(world, ALICE).pipe(
          isGone,
          Effect.provide(keeping(world, { patience: "2 seconds" })),
        );
        assert.strictEqual(yield* minedBy(KEEPER), 2);
      }),
    );

    it.effect("forgets what the node refused, and sends it again with the next block", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        const alerts = yield* makeAlerts;
        yield* atRisk(world, ALICE);
        let isPoor = false;
        const { httpUrl } = yield* AnvilNode.AnvilNode;
        const poor = RpcError.fromWire({
          code: -32003,
          message: "Insufficient funds for gas * price + value",
        });
        const network = Transport.layer(
          anvil.pipe(
            Transport.http(httpUrl),
            Transport.wrap({
              request: (request, next) =>
                isPoor && request.method === "eth_sendRawTransaction"
                  ? Effect.fail(poor)
                  : next(request),
            }),
          ),
        ).pipe(Layer.provide(FetchHttpClient.layer));
        yield* Effect.gen(function* () {
          yield* holdBlocks;
          isPoor = true;
          yield* mineAtPrice(world, 2_800);
          const [alert] = yield* alerts.sent.pipe(eventually((sent) => sent.length > 0));
          assert.include(alert, "failed");
          yield* saved(world).pipe(eventually(({ notes }) => notes.length === 0));
          isPoor = false;
          yield* emptyBlock;
          yield* pooledBecome(1);
          yield* Anvil.setAutomine(true);
          yield* Anvil.mine();
          yield* debtOf(world, ALICE).pipe(isGone);
          assert.strictEqual(yield* minedBy(KEEPER), 2);
        }).pipe(
          Effect.provide(keeping(world, { alerts: alerts.layer }).pipe(Layer.provide(network))),
        );
      }),
    );

    it.effect("raises its fees up to the limit, then says that it is stuck", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        const alerts = yield* makeAlerts;
        const maxFeePerGas = 4n * Amount.gwei;
        yield* atRisk(world, ALICE);
        yield* Effect.gen(function* () {
          yield* holdBlocks;
          yield* mineAtPrice(world, 2_800);
          const [alert] = yield* alerts.sent.pipe(eventually((sent) => sent.length > 0));
          assert.include(alert, "is stuck");
          const [sent] = yield* pooled;
          const fee = Number(sent && feeOf(sent));
          // a node takes a tenth more, and that is over the limit
          assert.isAtMost(fee, Number(maxFeePerGas));
          assert.isAbove(1.1 * fee, Number(maxFeePerGas));
        }).pipe(
          Effect.provide(
            keeping(world, {
              alerts: alerts.layer,
              maxFeePerGas,
              patience: "500 millis",
              stopWithin: "0 millis",
            }),
          ),
        );
      }),
    );

    it.effect("says so when the oracle has no price, and goes on when it has one", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        const alerts = yield* makeAlerts;
        yield* atRisk(world, ALICE);
        yield* Effect.gen(function* () {
          yield* minedBy(KEEPER).pipe(eventually((count) => count === 1));
          yield* world.setPrice(0);
          const [alert] = yield* alerts.sent.pipe(eventually((sent) => sent.length > 0));
          assert.include(alert, "price");
          yield* world.setPrice(2_800);
          yield* debtOf(world, ALICE).pipe(isGone);
        }).pipe(Effect.provide(keeping(world, { alerts: alerts.layer })));
      }),
    );

    it.effect("ends with a bug in what runs on the side: something can start it again", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        yield* atRisk(world, ALICE);
        const alerts = Layer.succeed(Alerts)({ send: () => Effect.die("a bug") });
        const keeper = yield* Effect.forkScoped(keep(world, { alerts }));
        yield* holdBlocks;
        yield* mineAtPrice(world, 2_800);
        yield* pooledBecome(1);
        // it reverts, and the alert of that is where the bug is
        yield* priceBecomes(world, 3_000);
        yield* Anvil.mine();
        const exit = yield* Fiber.await(keeper);
        assert.isTrue(Exit.isFailure(exit) && Cause.hasDies(exit.cause));
      }),
    );
  });
});
