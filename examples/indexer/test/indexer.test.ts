import { assert, describe, layer } from "@effect/vitest";
import { Effect } from "effect";
import { Erc20, Transport, Tx } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { AnvilNode } from "@ethect/core/testing";
import { deployToken, eventually } from "@ethect/examples-devnet";
import { Indexer } from "../src/Indexer.ts";
import type { Source } from "../src/source.ts";
import { Store } from "../src/Store.ts";
import {
  ALICE,
  amountsBecome,
  BOB,
  first,
  indexing,
  mint,
  second,
  temporaryDatabase,
  token,
  TwoChains,
} from "./support.ts";

layer(TwoChains, { buildPerTest: true, excludeTestServices: true })("the indexer", (it) => {
  it.effect("saves the past, then each block", () =>
    Effect.gen(function* () {
      const usdc = yield* token;
      yield* mint(usdc, ALICE, 100n);
      yield* mint(usdc, ALICE, 20n);
      yield* Effect.gen(function* () {
        yield* amountsBecome(100, 20);
        yield* Erc20(usdc.address).transfer(BOB, 5n).pipe(Tx.send);
        yield* amountsBecome(100, 20, 5);

        const store = yield* Store;
        assert.deepStrictEqual(yield* store.balances(ALICE), [
          {
            chainId: first.id,
            token: usdc.address,
            symbol: "USDC",
            decimals: 6,
            units: 115n,
            savedBlock: Number(yield* Eth.blockNumber()),
          },
        ]);
        assert.strictEqual(yield* Erc20(usdc.address).balanceOf(ALICE), 115n);

        const { status } = yield* Indexer;
        const [stands] = yield* status;
        assert.strictEqual(stands?.headBlock, yield* Eth.blockNumber());
        assert.isDefined(stands?.savedAt);
      }).pipe(Effect.provide(indexing([usdc], yield* temporaryDatabase)));
    }).pipe(Transport.on(first)),
  );

  it.effect("drops what a reorg took back", () =>
    Effect.gen(function* () {
      const usdc = yield* token;
      yield* mint(usdc, ALICE, 1n);
      yield* Effect.gen(function* () {
        yield* mint(usdc, ALICE, 2n);
        yield* amountsBecome(1, 2);
        yield* AnvilNode.reorg(1);
        yield* amountsBecome(1);
        yield* mint(usdc, ALICE, 3n);
        yield* amountsBecome(1, 3);
      }).pipe(Effect.provide(indexing([usdc], yield* temporaryDatabase)));
    }).pipe(Transport.on(first)),
  );
});

describe.runIf(process.env["NIGHT"])("at night", () => {
  layer(TwoChains, { buildPerTest: true, excludeTestServices: true })("the indexer", (it) => {
    it.effect("starts again where it stopped, and finds a reorg it did not see", () =>
      Effect.gen(function* () {
        const usdc = yield* token;
        const database = yield* temporaryDatabase;
        const run = Effect.provide(indexing([usdc], database));

        yield* mint(usdc, ALICE, 1n);
        yield* amountsBecome(1).pipe(run);
        // stopped here: a transfer is mined, and read by the next run
        yield* mint(usdc, ALICE, 2n);
        yield* amountsBecome(1, 2).pipe(run);
        // stopped again: that transfer is taken back, and others are mined
        yield* AnvilNode.reorg(1);
        yield* mint(usdc, ALICE, 3n);
        yield* amountsBecome(1, 3).pipe(run);
      }).pipe(Transport.on(first)),
    );

    it.effect("follows a reorg below the block it started again from", () =>
      Effect.gen(function* () {
        const usdc = yield* token;
        const run = Effect.provide(indexing([usdc], yield* temporaryDatabase));

        yield* mint(usdc, ALICE, 1n);
        yield* mint(usdc, ALICE, 2n);
        yield* amountsBecome(1, 2).pipe(run);
        yield* Effect.gen(function* () {
          yield* mint(usdc, ALICE, 3n);
          yield* amountsBecome(1, 2, 3);
          // takes back a block of this run, and one of the run before it
          yield* AnvilNode.reorg(2);
          yield* amountsBecome(1);
        }).pipe(run);
      }).pipe(Transport.on(first)),
    );

    it.effect("keeps two chains apart, at the same address", () =>
      Effect.gen(function* () {
        const one = yield* token.pipe(Transport.on(first));
        const { fromBlock } = yield* deployToken("Other", "OTHER", 6, one.address).pipe(
          Transport.on(second),
        );
        const two = { ...one, chainId: second.id, fromBlock };
        yield* mint(one, ALICE, 1n).pipe(Transport.on(first));
        yield* mint(two, ALICE, 2n).pipe(Transport.on(second));

        yield* Effect.gen(function* () {
          const store = yield* Store;
          const held = yield* store
            .balances(ALICE)
            .pipe(eventually((balances) => balances.length === 2));
          assert.deepStrictEqual(
            held
              .toSorted((a, b) => a.chainId - b.chainId)
              .map(({ chainId, units }) => [chainId, units]),
            [
              [first.id, 1n],
              [second.id, 2n],
            ],
          );
          // a reorg of one leaves the other as it is
          yield* AnvilNode.reorg(1).pipe(Transport.on(first));
          const left = yield* store
            .balances(ALICE)
            .pipe(eventually((balances) => balances.length === 1));
          assert.strictEqual(left[0]?.chainId, second.id);
        }).pipe(Effect.provide(indexing([one, two], yield* temporaryDatabase)));
      }),
    );

    it.effect("follows a token that says neither its symbol nor its decimals", () =>
      Effect.gen(function* () {
        const silent: Source = { chainId: first.id, address: BOB, fromBlock: 0n };
        yield* Effect.gen(function* () {
          const { status } = yield* Indexer;
          yield* status.pipe(eventually(([source]) => source?.savedBlock === 0n));
        }).pipe(Effect.provide(indexing([silent], yield* temporaryDatabase)));
      }).pipe(Transport.on(first)),
    );
  });
});
