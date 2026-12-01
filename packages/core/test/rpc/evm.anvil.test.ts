import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Address } from "../../src/index.ts";
import { Anvil, Eth, Evm } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";

/** An account the node holds no key for. */
const stranger = Address.make("0x00000000000000000000000000000000000000aa");

const timestamp = Effect.map(Eth.getBlockByNumber("latest", false), (block) => block!.timestamp);

anvil("evm: mining", (it) => {
  it.effect("mines on request, per transaction or on a timer", () =>
    Effect.gen(function* () {
      const [from, to] = yield* Eth.accounts();
      yield* Evm.setAutomine(false);
      assert.isFalse(yield* Anvil.getAutomine());
      const hash = yield* Eth.sendTransaction({ from: from!, to: to!, value: 1n });
      assert.strictEqual(yield* Evm.mine(), "0x0");
      assert.deepStrictEqual((yield* Eth.getBlockByNumber(1n, false))?.transactions, [hash]);

      assert.strictEqual(yield* Evm.mine({ blocks: 2 }), "0x0");
      assert.strictEqual(yield* Eth.blockNumber(), 3n);
      yield* Evm.mine({ timestamp: 2_000_000_000n });
      assert.strictEqual(yield* timestamp, 2_000_000_000n);

      const mined = yield* Evm.mineDetailed({ timestamp: 2_000_000_100n, blocks: 2 });
      assert.deepStrictEqual(
        mined.map((block) => block.number),
        [5n, 6n],
      );
      assert.strictEqual(mined[0]!.timestamp, 2_000_000_100n);
      assert.strictEqual((yield* Evm.mineDetailed()).length, 1);

      yield* Evm.setAutomine(true);
      assert.isTrue(yield* Anvil.getAutomine());
      yield* Evm.setIntervalMining(60);
      assert.strictEqual(yield* Anvil.getIntervalMining(), 60);
      yield* Evm.setIntervalMining(0);
      assert.isNull(yield* Anvil.getIntervalMining());
    }),
  );
});

anvil("evm: state", (it) => {
  it.effect("sets a nonce and the gas limit of blocks", () =>
    Effect.gen(function* () {
      const account = yield* stranger;
      yield* Evm.setAccountNonce(account, 7);
      assert.strictEqual(yield* Eth.getTransactionCount(account), 7);

      assert.isTrue(yield* Evm.setBlockGasLimit(20_000_000n));
      yield* Evm.mine();
      assert.strictEqual((yield* Eth.getBlockByNumber("latest", false))?.gasLimit, 20_000_000n);
    }),
  );
});

anvil("evm: time", (it) => {
  it.effect("moves the clock", () =>
    Effect.gen(function* () {
      const genesis = yield* timestamp;
      // The answer is the whole offset of the node's clock, in seconds, and not what was asked.
      // Anvil reads the time twice as it starts, for its first block and then for its clock.
      // When a second ends between the two, the clock starts one second behind: 3599.
      assert.oneOf(yield* Evm.increaseTime(3600n), [3599, 3600]);
      yield* Evm.mine();
      assert.isTrue((yield* timestamp) >= genesis + 3600n);

      yield* Evm.setNextBlockTimestamp(2_000_000_000n);
      yield* Evm.mine();
      assert.strictEqual(yield* timestamp, 2_000_000_000n);

      // the clock stands at the latest block: this moves it a thousand seconds on
      assert.isAtLeast(yield* Evm.setTime(2_000_001_000n), 999);
      yield* Evm.mine();
      // the clock goes on from there: a second can end before the block is mined
      assert.oneOf(yield* timestamp, [2_000_001_000n, 2_000_001_001n]);
    }),
  );
});

anvil("evm: history", (it) => {
  it.effect("snapshots the chain and reverts to it", () =>
    Effect.gen(function* () {
      const account = yield* stranger;
      const snapshot = yield* Evm.snapshot();
      yield* Anvil.setBalance(account, 1n);
      yield* Evm.mine();

      assert.isTrue(yield* Evm.revert(snapshot));
      assert.strictEqual(yield* Eth.getBalance(account), 0n);
      assert.strictEqual(yield* Eth.blockNumber(), 0n);
      assert.isFalse(yield* Evm.revert(snapshot));
    }),
  );
});
