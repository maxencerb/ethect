import { assert } from "@effect/vitest";
import { Effect, Fiber, Stream } from "effect";
import { Eth } from "../../src/rpc.ts";
import { everyPushTransport } from "../harness/anvil.ts";
import { transfer } from "../harness/chain.ts";
import * as Contract from "../harness/contract.ts";

/**
 * Collects `count` items of a subscription while repeating `act`, which makes
 * the node push. Acting until the items are in avoids having to know when the
 * subscription became live.
 */
const collect = <A, E, R, E2, R2>(
  stream: Stream.Stream<A, E, R>,
  count: number,
  act: Effect.Effect<unknown, E2, R2>,
) =>
  Effect.gen(function* () {
    const items = yield* stream.pipe(Stream.take(count), Stream.runCollect, Effect.forkChild);
    yield* Effect.repeat(act, { until: () => items.pollUnsafe() !== undefined });
    return yield* Fiber.join(items);
  });

everyPushTransport("subscriptions", (it) => {
  it.effect("newHeads pushes each new block header, in order", () =>
    Effect.gen(function* () {
      const heads = yield* collect(Eth.subscribe.newHeads(), 3, transfer);
      const first = heads[0]!.number!;
      assert.deepStrictEqual(
        heads.map((head) => head.number),
        [first, first + 1n, first + 2n],
      );
      assert.strictEqual(heads[1]!.parentHash, heads[0]!.hash);
    }),
  );

  it.effect("logs pushes the logs matching its filter, and keeps subscriptions apart", () =>
    Effect.gen(function* () {
      const [from] = yield* Eth.accounts();
      const contract = yield* Contract.deploy(from!);
      const emit = Contract.store(from!, contract, 1);
      // no log has this topic: this subscription stays silent while the other one fills
      const other: Array<unknown> = [];
      yield* Eth.subscribe.logs({ topics: [Contract.word(1)] }).pipe(
        Stream.runForEach((log) => Effect.sync(() => other.push(log))),
        Effect.forkScoped,
      );
      const matching = yield* collect(
        Eth.subscribe.logs({ address: contract, topics: [Contract.topic] }),
        2,
        emit,
      );
      assert.deepStrictEqual(
        matching.map((log) => [log.address, log.topics, log.data]),
        Array(2).fill([contract, [Contract.topic], Contract.word(1)]),
      );
      assert.deepStrictEqual(other, []);
    }),
  );

  it.effect("newPendingTransactions pushes hashes, or transactions in full", () =>
    Effect.gen(function* () {
      const sent: Array<string> = [];
      const send = Effect.map(transfer, (receipt) => sent.push(receipt.transactionHash));
      const hashes = yield* collect(Eth.subscribe.newPendingTransactions(), 2, send);
      const transactions = yield* collect(Eth.subscribe.newPendingTransactions(true), 2, send);
      for (const hash of hashes) assert.include(sent, hash);
      for (const transaction of transactions) {
        assert.include(sent, transaction.hash);
        assert.strictEqual(transaction.value, 1n);
      }
    }),
  );

  it.effect("transactionReceipts pushes the receipts of each block, all or those asked for", () =>
    Effect.gen(function* () {
      const sent: Array<string> = [];
      const send = Effect.map(transfer, (receipt) => sent.push(receipt.transactionHash));
      const [receipts] = yield* collect(Eth.subscribe.transactionReceipts(), 1, send);
      assert.strictEqual(receipts![0]!.status, "success");
      assert.include(sent, receipts![0]!.transactionHash);

      // no transaction has this hash: the subscription stays silent
      const other: Array<unknown> = [];
      yield* Eth.subscribe.transactionReceipts({ transactionHashes: [Contract.word(1)] }).pipe(
        Stream.runForEach((receipts) => Effect.sync(() => other.push(receipts))),
        Effect.forkScoped,
      );
      yield* collect(Eth.subscribe.transactionReceipts(), 2, send);
      assert.deepStrictEqual(other, []);
    }),
  );

  it.effect("syncing is accepted, and a subscription that ends leaves the connection usable", () =>
    Effect.gen(function* () {
      // calls are answered in order, so the node has accepted the subscription by then
      yield* Eth.subscribe.syncing().pipe(Stream.interruptWhen(Eth.chainId()), Stream.runDrain);
      assert.strictEqual((yield* collect(Eth.subscribe.newHeads(), 1, transfer)).length, 1);
    }),
  );
});
