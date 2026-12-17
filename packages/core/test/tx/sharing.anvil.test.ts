import { assert } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { type Hash, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import * as Refusing from "../harness/refusing.ts";
import { aLook, eventually, fees, quickly } from "./kit.ts";

/**
 * Transfers of one account that stay in the pool, however many blocks are mined: they are sent
 * from the nonce after its next one. `release` sends the one they wait behind.
 */
const queued = (count: number) =>
  Effect.gen(function* () {
    const [alice, bob] = yield* Eth.accounts();
    yield* Chain.automine(false);
    const next = yield* Eth.getTransactionCount(alice!, "pending");
    const transfer = (nonce: number) =>
      Eth.sendTransaction({ from: alice!, to: bob!, value: 1n, nonce, ...fees });
    const hashes = yield* Effect.forEach(
      Array.from({ length: count }, (_, index) => next + 1 + index),
      transfer,
    );
    return { hashes, release: transfer(next) };
  });

/** A wait per hash, all at once, beside the test. */
const waitingFor = (hashes: ReadonlyArray<Hash.Hash>) =>
  Effect.forkChild(Effect.forEach(hashes, (hash) => Tx.wait(hash), { concurrency: "unbounded" }));

anvil("Tx.wait: many at once", (it) => {
  /**
   * Waits until this many receipts were asked for by their hash, and this many blocks' receipts,
   * then says there were no more, a look later: a slower machine can only pass that.
   */
  const asked = (
    requests: ReturnType<typeof Counting.make>,
    counts: { readonly byHash: number; readonly byBlock?: number },
  ) =>
    Effect.gen(function* () {
      yield* eventually(
        () =>
          requests.count("eth_getTransactionReceipt") >= counts.byHash &&
          requests.count("eth_getBlockReceipts") >= (counts.byBlock ?? 0),
      );
      // and no more than that, once every wait has looked
      yield* aLook;
      assert.strictEqual(requests.count("eth_getTransactionReceipt"), counts.byHash);
      assert.strictEqual(requests.count("eth_getBlockReceipts"), counts.byBlock ?? 0);
    });

  /**
   * Waits until every wait has taken its first head, the one before any block the test mines.
   * Each asks there who sent its transaction, once: until all have, a block mined could be the
   * first head of one, and at its first head a wait asks for no receipt, since it read it a
   * moment before. The first look of each, its receipt by hash, came before.
   */
  const watching = (requests: ReturnType<typeof Counting.make>, waits: number) =>
    Effect.gen(function* () {
      yield* eventually(() => requests.count("eth_getTransactionByHash") >= waits);
      assert.strictEqual(requests.count("eth_getTransactionByHash"), waits);
      yield* asked(requests, { byHash: waits });
    });

  it.effect("fifty waits ask for receipts once per block, not once each", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { hashes, release } = yield* queued(50);
      const waiting = yield* waitingFor(hashes).pipe(requests.provide);
      // The first look is each wait's own: its transaction may be in any block.
      yield* watching(requests, 50);

      // Three blocks that hold none of them, then the one that holds them all.
      for (let block = 1; block <= 3; block++) {
        yield* Chain.mine();
        yield* asked(requests, { byHash: 50, byBlock: block });
      }
      yield* release;
      yield* Chain.mine();
      const receipts = yield* Fiber.join(waiting);

      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.transactionHash),
        hashes,
      );
      // Four blocks since the first look: four requests for receipts, for the fifty waits.
      assert.strictEqual(requests.count("eth_getBlockReceipts"), 4);
      assert.strictEqual(requests.count("eth_getTransactionReceipt"), 50);
      // Who sent each is asked once. Where the sender's nonce stands, once per head for them all.
      assert.strictEqual(requests.count("eth_getTransactionByHash"), 50);
      assert.isAtMost(requests.count("eth_getTransactionCount"), 5);
    }).pipe(quickly),
  );

  it.effect("eight waits ask for their receipts by hash: a block's receipts are not worth it", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { hashes, release } = yield* queued(8);
      const waiting = yield* waitingFor(hashes).pipe(requests.provide);
      yield* watching(requests, 8);
      yield* Chain.mine();
      yield* asked(requests, { byHash: 16 });
      yield* release;
      yield* Chain.mine();
      yield* Fiber.join(waiting);
      assert.strictEqual(requests.count("eth_getBlockReceipts"), 0);
      assert.strictEqual(requests.count("eth_getTransactionReceipt"), 24);
    }).pipe(quickly),
  );

  it.effect("a node without eth_getBlockReceipts is asked once, then for each receipt", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { hashes, release } = yield* queued(12);
      const waiting = yield* waitingFor(hashes).pipe(
        requests.provide,
        Refusing.over({ methods: ["eth_getBlockReceipts"] }),
      );
      yield* watching(requests, 12);
      yield* Chain.mine();
      yield* asked(requests, { byHash: 24, byBlock: 1 });
      yield* Chain.mine();
      yield* asked(requests, { byHash: 36, byBlock: 1 });
      yield* release;
      yield* Chain.mine();
      const receipts = yield* Fiber.join(waiting);
      assert.strictEqual(receipts.length, 12);
      assert.strictEqual(requests.count("eth_getBlockReceipts"), 1);
      assert.strictEqual(requests.count("eth_getTransactionReceipt"), 48);
    }).pipe(quickly),
  );

  it.effect("a wait that ends no longer counts: the others go back to asking by hash", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { hashes, release } = yield* queued(10);
      const [kept, ...others] = hashes;
      // one transport for both: what waits share, they share per transport
      const [waiting, leaving] = yield* Effect.all([waitingFor([kept!]), waitingFor(others)]).pipe(
        requests.provide,
      );
      yield* watching(requests, 10);
      yield* Chain.mine();
      // ten are waited for: the block's receipts were asked for, once
      yield* asked(requests, { byHash: 10, byBlock: 1 });
      yield* Fiber.interrupt(leaving);
      yield* Chain.mine();
      yield* asked(requests, { byHash: 11, byBlock: 1 });
      yield* release;
      yield* Chain.mine();
      assert.strictEqual((yield* Fiber.join(waiting))[0]?.transactionHash, kept);
    }).pipe(quickly),
  );
});
