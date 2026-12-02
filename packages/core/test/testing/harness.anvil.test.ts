import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Address } from "../../src/index.ts";
import { Anvil, Eth, Txpool } from "../../src/rpc.ts";
import * as Batch from "../../src/internal/bytecode/Batch.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import * as Refusing from "../harness/refusing.ts";

/** The first two accounts of the node. */
const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

/** The hashes of the blocks at the given numbers. */
const hashes = (...numbers: ReadonlyArray<bigint>) =>
  Effect.forEach(numbers, (number) =>
    Effect.map(Eth.getBlockByNumber(number, false), (block) => block!.hash),
  );

/** The reason a node refused a request with. */
const reason = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(effect), (error) =>
    "reason" in error ? (error.reason as { readonly _tag: string })._tag : error._tag,
  );

anvil("harness: the chain", (it) => {
  it.effect("mines on request once automine is off, and drops a pending transaction", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      yield* Chain.automine(false);
      const kept = yield* Eth.sendTransaction({ from: alice, to: bob, value: 1n });
      const dropped = yield* Eth.sendTransaction({ from: bob, to: alice, value: 1n });
      assert.strictEqual(yield* Eth.blockNumber(), 0n);
      assert.strictEqual((yield* Txpool.status()).pending, 2);

      assert.strictEqual(yield* Chain.drop(dropped), dropped);
      assert.isNull(yield* Eth.getTransactionByHash(dropped));
      yield* Chain.mine(3);
      assert.strictEqual(yield* Eth.blockNumber(), 3n);
      assert.strictEqual((yield* Chain.mined(kept)).blockNumber, 1n);
      assert.isNull(yield* Eth.getTransactionReceipt(dropped));

      yield* Chain.automine(true);
      assert.strictEqual((yield* Chain.transfer).blockNumber, 4n);
    }),
  );

  it.effect("replaces the last blocks with others, even empty ones, and again", () =>
    Effect.gen(function* () {
      yield* Chain.mine(3);
      const before = yield* hashes(1n, 2n, 3n);
      assert.deepStrictEqual(yield* Chain.reorg(2), []);
      const after = yield* hashes(1n, 2n, 3n);
      assert.strictEqual(yield* Eth.blockNumber(), 3n);
      assert.strictEqual(after[0], before[0]);
      assert.notStrictEqual(after[1], before[1]);
      assert.notStrictEqual(after[2], before[2]);
      // the new blocks follow the one that stayed
      assert.strictEqual((yield* Eth.getBlockByNumber(2n, false))!.parentHash, before[0]);

      yield* Chain.reorg(2);
      const again = yield* hashes(2n, 3n);
      assert.notInclude([before[1], after[1]], again[0]);
      assert.notInclude([before[2], after[2]], again[1]);
    }),
  );

  it.effect("loses what the replaced blocks held, and gives it to send again", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const first = yield* Chain.transfer;
      const second = yield* Chain.transfer;
      assert.strictEqual(yield* Eth.getBalance(bob, "latest"), 10n ** 22n + 2n);

      const lost = yield* Chain.reorg(1);
      assert.strictEqual(lost.length, 1);
      assert.strictEqual(yield* Eth.blockNumber(), 2n);
      assert.isNull(yield* Eth.getTransactionReceipt(second.transactionHash));
      assert.isNull(yield* Eth.getTransactionByHash(second.transactionHash));
      assert.strictEqual((yield* Txpool.status()).pending, 0);
      assert.strictEqual(yield* Eth.getBalance(bob, "latest"), 10n ** 22n + 1n);
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "latest"), 1);
      // the block before the reorg is as it was
      assert.strictEqual(
        (yield* Eth.getTransactionReceipt(first.transactionHash))!.blockHash,
        first.blockHash,
      );

      // sent again as it was signed, it is the same transaction, in another block
      assert.strictEqual(yield* Eth.sendRawTransaction(lost[0]!), second.transactionHash);
      const again = yield* Chain.mined(second.transactionHash);
      assert.strictEqual(again.blockNumber, 3n);
      assert.notStrictEqual(again.blockHash, second.blockHash);
    }),
  );

  it.effect("keeps the transactions of the replaced blocks when asked, at their heights", () =>
    Effect.gen(function* () {
      const { bob } = yield* users;
      const first = yield* Chain.transfer;
      yield* Chain.mine();
      const third = yield* Chain.transfer;

      const lost = yield* Chain.reorg(3, { keep: true });
      assert.strictEqual(lost.length, 2);
      assert.strictEqual(yield* Eth.blockNumber(), 3n);
      const receipts = yield* Effect.forEach([first, third], ({ transactionHash }) =>
        Chain.mined(transactionHash),
      );
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.blockNumber),
        [1n, 3n],
      );
      assert.notStrictEqual(receipts[0]!.blockHash, first.blockHash);
      assert.notStrictEqual(receipts[1]!.blockHash, third.blockHash);
      assert.strictEqual(yield* Eth.getBalance(bob, "latest"), 10n ** 22n + 2n);
      // mining per transaction is as it was found
      assert.isTrue(yield* Anvil.getAutomine());
    }),
  );
});

anvil("harness: transports", (it) => {
  it.effect("counts the requests of the program it is given", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const counter = Counting.make();
      yield* Effect.all([
        Eth.blockNumber(),
        Eth.getBalance(alice, "latest"),
        Eth.blockNumber(),
      ]).pipe(counter.provide);
      // not counted: it does not go through the counter
      yield* Eth.blockNumber();
      assert.strictEqual(counter.count("eth_blockNumber"), 2);
      assert.strictEqual(counter.count("eth_call"), 0);
      assert.deepStrictEqual(counter.requests, [
        { method: "eth_blockNumber", params: [] },
        { method: "eth_getBalance", params: [Address.checksum(alice), "latest"] },
        { method: "eth_blockNumber", params: [] },
      ]);
    }),
  );

  it.effect("refuses a method, and every filter method", () =>
    Effect.gen(function* () {
      const noSimulation = Refusing.over({ methods: ["eth_simulateV1"] });
      const simulation = Eth.simulateV1({ blockStateCalls: [] });
      assert.strictEqual(yield* reason(simulation).pipe(noSimulation), "MethodNotFound");
      assert.strictEqual(yield* Eth.blockNumber().pipe(noSimulation), 0n);

      const noFilters = Refusing.over({ filters: true });
      assert.strictEqual(yield* reason(Eth.newFilter({})).pipe(noFilters), "MethodNotFound");
      assert.strictEqual(yield* reason(Eth.newBlockFilter()).pipe(noFilters), "MethodNotFound");
      assert.deepStrictEqual(yield* Eth.getLogs({}).pipe(noFilters), []);
    }),
  );

  it.effect("refuses a state override, and serves the same call without one", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const noOverrides = Refusing.over({ stateOverrides: true });
      const request = { from: alice, to: alice, data: "0x" } as const;
      const override = { [alice]: { code: Batch.runtime } };
      assert.strictEqual(yield* Eth.call(request, "latest", override), "0x");
      assert.strictEqual(
        yield* reason(Eth.call(request, "latest", override)).pipe(noOverrides),
        "InvalidParams",
      );
      assert.strictEqual(
        yield* reason(Eth.estimateGas(request, "latest", override)).pipe(noOverrides),
        "InvalidParams",
      );
      assert.strictEqual(yield* Eth.call(request, "latest").pipe(noOverrides), "0x");
    }),
  );

  it.effect("refuses logs over more blocks than it is told, and counts what it refuses", () =>
    Effect.gen(function* () {
      yield* Chain.mine(10);
      const counter = Counting.make();
      const narrow = Refusing.over({ maxRange: 5 });
      const logs = (fromBlock: bigint, toBlock: bigint | "latest") =>
        Eth.getLogs({ fromBlock, toBlock }).pipe(counter.provide, narrow);
      assert.deepStrictEqual(yield* logs(1n, 5n), []);
      assert.strictEqual(yield* reason(logs(1n, 6n)), "LimitExceeded");
      // a tag is the block it names: the head is 10
      assert.deepStrictEqual(yield* logs(6n, "latest"), []);
      assert.strictEqual(yield* reason(logs(5n, "latest")), "LimitExceeded");
      assert.strictEqual(counter.count("eth_getLogs"), 4);
    }),
  );
});
