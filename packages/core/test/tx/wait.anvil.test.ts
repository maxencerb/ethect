import { assert } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { Err, type Hash, type Transport, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestSigner } from "../../src/testing.ts";
import { ExceededMaxDeposit } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { aLook, ANVIL, CAP, eventually, fees, more, quickly, sendNow, setup } from "./kit.ts";

/** A wait that runs beside the test. */
const beside = <A, E, R>(wait: Effect.Effect<A, E, R>) => Effect.forkChild(wait.pipe(quickly));

const isDone = (fiber: Fiber.Fiber<unknown, unknown>) => fiber.pollUnsafe() !== undefined;

/** The first two accounts of the node. */
const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

/** A transfer that stays in the pool until a block is mined. */
const pendingTransfer = Effect.gen(function* () {
  const { alice, bob } = yield* users;
  yield* Chain.automine(false);
  const nonce = yield* Eth.getTransactionCount(alice, "pending");
  const request = { from: alice, to: bob, value: 1n, nonce, ...fees };
  return { alice, bob, nonce, request, hash: yield* Eth.sendTransaction(request) };
});

anvil("Tx.wait: a transaction hash", (it) => {
  it.effect("gives the receipt of a transaction that is in a block, with one request", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const mined = yield* Chain.transfer;
      const receipt = yield* Tx.wait(mined.transactionHash).pipe(requests.provide, quickly);
      assert.deepStrictEqual(receipt, mined);
      assert.deepStrictEqual(
        requests.requests.map((request) => request.method),
        ["eth_getBlockByNumber", "eth_getTransactionReceipt"],
      );
    }),
  );

  it.effect("waits for a transaction that is in the pool to be in a block", () =>
    Effect.gen(function* () {
      const { hash } = yield* pendingTransfer;
      const waiting = yield* beside(Tx.wait(hash));
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      const receipt = yield* Fiber.join(waiting);
      assert.deepStrictEqual(receipt, yield* Eth.getTransactionReceipt(hash));
      assert.strictEqual(receipt.status, "success");
    }),
  );

  it.effect("confirmations: 3 waits for the head to be two blocks past it", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const waiting = yield* beside(Tx.wait(mined.transactionHash, { confirmations: 3 }));
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      assert.deepStrictEqual(yield* Fiber.join(waiting), mined);
      assert.strictEqual((yield* Eth.blockNumber()) - mined.blockNumber + 1n, 3n);
    }),
  );

  for (const [tag, behind] of [
    ["safe", 32],
    ["finalized", 64],
  ] as const) {
    it.effect(`confirmations: "${tag}" waits for that block to reach it`, () =>
      Effect.gen(function* () {
        const mined = yield* Chain.transfer;
        const waiting = yield* beside(Tx.wait(mined.transactionHash, { confirmations: tag }));
        // anvil's block of that tag is this many blocks behind its head
        yield* Chain.mine(behind - 1);
        yield* aLook;
        const reached = yield* Eth.getBlockByNumber(tag, false);
        assert.strictEqual(reached?.number, mined.blockNumber - 1n);
        assert.isFalse(isDone(waiting));
        yield* Chain.mine();
        assert.deepStrictEqual(yield* Fiber.join(waiting), mined);
      }),
    );
  }

  it.effect("needs no signer, and gives one receipt", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      // no `Signer` is provided anywhere in this test
      const receipt = yield* Tx.wait(mined.transactionHash, { confirmations: 1 }).pipe(quickly);
      assert.strictEqual(receipt.transactionHash, mined.transactionHash);
    }),
  );
});

anvil("Tx.wait: a reorg", (it) => {
  it.effect("takes the receipt away, and the transaction is waited for again", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const waiting = yield* beside(Tx.wait(mined.transactionHash, { confirmations: 3 }));
      yield* aLook;
      // its block is replaced by one that does not hold it: it is neither mined nor pending
      const [raw] = yield* Chain.reorg(1);
      yield* aLook;
      assert.isNull(yield* Eth.getTransactionReceipt(mined.transactionHash));
      assert.isFalse(isDone(waiting));
      // the same transaction is mined again, a block later
      yield* Eth.sendRawTransaction(raw!);
      yield* Chain.mine();
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      const receipt = yield* Fiber.join(waiting);
      assert.strictEqual(receipt.transactionHash, mined.transactionHash);
      assert.strictEqual(receipt.blockNumber, mined.blockNumber + 1n);
      assert.notStrictEqual(receipt.blockHash, mined.blockHash);
      assert.strictEqual((yield* Eth.blockNumber()) - receipt.blockNumber + 1n, 3n);
    }),
  );

  it.effect("that keeps the transaction, in another block: the receipt is the new one", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const waiting = yield* beside(Tx.wait(mined.transactionHash, { confirmations: 2 }));
      yield* aLook;
      yield* Chain.reorg(1, { keep: true });
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      const receipt = yield* Fiber.join(waiting);
      assert.strictEqual(receipt.blockNumber, mined.blockNumber);
      assert.notStrictEqual(receipt.blockHash, mined.blockHash);
      assert.deepStrictEqual(receipt, yield* Eth.getTransactionReceipt(mined.transactionHash));
    }),
  );
});

anvil("Tx.wait: a transaction that is replaced", (it) => {
  /**
   * A wait on a transfer that is in the pool, and how many times it looked at the nonce of its
   * sender: once per head at which the transfer had no receipt.
   */
  const waitingOn = <A, E>(
    wait: (
      transfer: Effect.Success<typeof pendingTransfer>,
    ) => Effect.Effect<A, E, Transport.Transport>,
  ) =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const transfer = yield* pendingTransfer;
      const waiting = yield* beside(wait(transfer).pipe(requests.provide));
      const looked = (times: number) =>
        eventually(() => requests.count("eth_getTransactionCount") === times);
      yield* looked(1);
      return { ...transfer, requests, waiting, looked };
    });

  it.effect("follows a fee bump: the same call under another hash", () =>
    Effect.gen(function* () {
      const { hash, request, waiting, looked } = yield* waitingOn(({ hash }) => Tx.wait(hash));
      const bumped = yield* Eth.sendTransaction({ ...request, ...more });
      assert.notStrictEqual(bumped, hash);
      yield* Chain.mine();
      // its nonce is taken at one head: that may still be a receipt on its way
      yield* looked(2);
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      const receipt = yield* Fiber.join(waiting);
      assert.strictEqual(receipt.transactionHash, bumped);
      assert.strictEqual(receipt.status, "success");
    }),
  );

  it.effect("fails with TxDropped and replacedBy when another call took its nonce", () =>
    Effect.gen(function* () {
      const { alice, hash, nonce, waiting, looked } = yield* waitingOn(({ hash }) => Tx.wait(hash));
      // a cancellation: nothing, to yourself, at the same nonce
      const cancel = yield* Eth.sendTransaction({
        from: alice,
        to: alice,
        value: 0n,
        nonce,
        ...more,
      });
      yield* Chain.mine();
      yield* looked(2);
      yield* Chain.mine();
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Dropped);
      assert.deepStrictEqual(
        [error.transaction, error.replacedBy, error.receipts],
        [hash, cancel, []],
      );
      assert.strictEqual(
        error.message,
        `The transaction ${hash} was replaced by ${cancel}, which took its nonce`,
      );
    }),
  );

  it.effect("with its nonce given, asks the node nothing of it: any replacement drops it", () =>
    Effect.gen(function* () {
      const { request, requests, waiting, looked } = yield* waitingOn(({ alice, hash, nonce }) =>
        Tx.wait({
          _tag: "Transactions",
          hashes: [hash],
          nonces: [nonce],
          from: alice,
          chainId: ANVIL,
        }),
      );
      // the same call with more fees: nothing says what the first one carried
      const bumped = yield* Eth.sendTransaction({ ...request, ...more });
      yield* Chain.mine();
      yield* looked(2);
      yield* Chain.mine();
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Dropped);
      assert.strictEqual(error.replacedBy, bumped);
      assert.strictEqual(requests.count("eth_getTransactionByHash"), 0);
    }),
  );

  it.effect("a nonce taken before the wait began: dropped, by a transaction it does not name", () =>
    Effect.gen(function* () {
      const { hash, request } = yield* pendingTransfer;
      yield* Eth.sendTransaction({ ...request, ...more });
      yield* Chain.mine(3);
      const waiting = yield* beside(Tx.wait(hash));
      yield* Effect.repeat(Effect.andThen(Chain.mine(), aLook), { until: () => isDone(waiting) });
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Dropped);
      assert.deepStrictEqual([error.transaction, error.replacedBy], [hash, undefined]);
    }),
  );
});

anvil("Tx.wait: a hash nobody knows", (it) => {
  const nobody = `0x${"5e".repeat(32)}` as Hash.Hash;

  it.effect("is given three heads, then is TxDropped", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const waiting = yield* beside(Tx.wait(nobody).pipe(requests.provide));
      /** The node is asked for the transaction at each head at which it has no receipt. */
      const looked = (times: number) =>
        eventually(() => requests.count("eth_getTransactionByHash") === times);
      yield* looked(1);
      yield* Chain.mine();
      yield* looked(2);
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Dropped);
      assert.deepStrictEqual([error.transaction, error.replacedBy], [nobody, undefined]);
      assert.strictEqual(error.message, `The transaction ${nobody} left the mempool`);
    }),
  );

  it.effect("so is a transaction that left the pool before the wait began", () =>
    Effect.gen(function* () {
      const { hash } = yield* pendingTransfer;
      yield* Chain.drop(hash);
      const waiting = yield* beside(Tx.wait(hash));
      yield* Effect.repeat(Effect.andThen(Chain.mine(), aLook), { until: () => isDone(waiting) });
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Dropped);
      assert.strictEqual(error.transaction, hash);
    }),
  );

  it.effect("holds the receipts of what was mined before it", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const mined = yield* Chain.transfer;
      const pending: Tx.Transactions = {
        _tag: "Transactions",
        hashes: [mined.transactionHash, nobody],
        from: alice,
        chainId: ANVIL,
      };
      const waiting = yield* beside(Tx.wait(pending));
      yield* Effect.repeat(Effect.andThen(Chain.mine(), aLook), { until: () => isDone(waiting) });
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Dropped);
      assert.deepStrictEqual(error.receipts, [mined]);
    }),
  );
});

anvil("Tx.wait: a transaction that reverted", (it) => {
  /** A deposit over the cap, mined: its gas is set, so nothing is estimated and it is sent. */
  const overTheCap = Effect.gen(function* () {
    const { alice, token, vault, vaultAt } = yield* setup;
    yield* sendNow(alice, token.approve(vaultAt, 1000n));
    const call = vault.deposit(CAP + 1n, alice);
    const pending = yield* Tx.submit(call, { transaction: { gas: 200_000n } });
    // this signer gives hashes: the node alone says where they stand
    return { alice, call, pending: pending as Tx.Transactions };
  }).pipe(Effect.provide(TestSigner.layer()));

  it.effect("with the errors of the call, fails with the typed reason and the receipt", () =>
    Effect.gen(function* () {
      const { alice, call, pending } = yield* overTheCap;
      const error = yield* Tx.wait(pending, { errors: Err.of([call]) }).pipe(Effect.flip, quickly);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 0);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      assert.deepStrictEqual(
        [error.reason.receiver, error.reason.assets, error.reason.max],
        [alice, CAP + 1n, CAP],
      );
      assert.deepStrictEqual(
        error.receipts.map((receipt) => [receipt.transactionHash, receipt.status]),
        [[pending.hashes[0], "reverted"]],
      );
    }),
  );

  it.effect("without errors, fails with a plain reason: the data nothing reads", () =>
    Effect.gen(function* () {
      const { pending } = yield* overTheCap;
      const error = yield* Tx.wait(pending).pipe(Effect.flip, quickly);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.reason._tag, "UnknownRevert");
      // ERC4626ExceededMaxDeposit(address,uint256,uint256)
      assert.strictEqual(
        error.reason._tag === "UnknownRevert" && error.reason.selector,
        "0x79012fb2",
      );
    }),
  );

  it.effect("a bare hash is no call of a list: the failure names no call", () =>
    Effect.gen(function* () {
      const { pending } = yield* overTheCap;
      const error = yield* Tx.wait(pending.hashes[0]!).pipe(Effect.flip, quickly);
      assert.instanceOf(error, Tx.Reverted);
      assert.isUndefined(error.call);
      assert.include(error.message, "A call reverted");
    }),
  );

  it.effect("for a reason the block before does not show: a revert with no data", () =>
    Effect.gen(function* () {
      const { alice, token, vault, vaultAt } = yield* setup;
      yield* sendNow(alice, token.approve(vaultAt, 1000n));
      yield* Chain.automine(false);
      // Two deposits in one block. The second is over the cap only because of the first, so it
      // does not revert when it is run again on the block before theirs.
      const pending = yield* Tx.submit([vault.deposit(CAP, alice), vault.deposit(1n, alice)], {
        transaction: { gas: 200_000n },
      });
      yield* Chain.mine();
      const error = yield* Tx.wait(pending).pipe(Effect.flip, quickly);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.deepStrictEqual(
        [error.reason._tag, error.reason._tag === "UnknownRevert" && error.reason.data],
        ["UnknownRevert", "0x"],
      );
      assert.deepStrictEqual(
        error.receipts.map((receipt) => receipt.status),
        ["success", "reverted"],
      );
    }).pipe(Effect.provide(TestSigner.layer({ unattended: true }))),
  );
});

anvil("Tx.wait: what was submitted", (it) => {
  it.effect("gives one receipt per hash, in their order, also after a round trip as JSON", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const submitted = yield* Tx.submit([token.transfer(bob, 1n), token.transfer(bob, 2n)]);
      const stored: Tx.Pending = JSON.parse(JSON.stringify(submitted));
      const receipts = yield* Tx.wait(stored).pipe(quickly);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.transactionHash),
        (submitted as Tx.Transactions).hashes,
      );
      assert.strictEqual(yield* token.balanceOf(bob), 3n);
      assert.strictEqual(receipts[0]?.from, alice);
    }).pipe(Effect.provide(TestSigner.layer({ unattended: true }))),
  );
});
